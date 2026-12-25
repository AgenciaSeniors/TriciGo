'use client';

// ============================================================
// Web dispute form — mirror of apps/client/app/ride/dispute/[rideId].tsx
// (PASS2 PR-J: close the web↔app parity gap for formal disputes).
//
// Same reasons, validations and submit path as mobile:
//   - reason picker (10 DisputeReason values) + required description
//   - up to 4 evidence photos → bucket `dispute-evidence` via the
//     storage-upload Edge Function (Storage rejects the browser's ES256
//     user JWT as anon, so a direct .upload() fails RLS — same workaround
//     as the web avatar upload in profile/edit/page.tsx)
//   - submit via disputeService.createDispute (shared @tricigo/api service)
//
// Gating mirrors mobile: feature flag `formal_disputes_enabled`, ride must
// be `completed`, and only one dispute per ride.
// ============================================================

import { useState, useEffect, useRef } from 'react';
import { getSupabaseClient, disputeService, useFeatureFlag } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { getErrorMessage } from '@tricigo/utils';
import type { DisputeReason } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { FormButton, FormField, FormMessage } from '@/components/FormField';
import { useRideHelpUrl } from '@/lib/useRideHelpUrl';
import { PlusIcon } from '../../../track/icons';
import { RideHelpNotice, RideHelpPage, RideHelpSent, useRideHelp, useRideHelpScope, type RideHelpScope } from '../RideHelp';

// Each reason with its key in the shared `rider` namespace (es/en/pt) and
// the Spanish default, which matches packages/i18n/src/locales/es/rider.json.
const REASONS: { code: DisputeReason; labelKey: string; defaultLabel: string }[] = [
  { code: 'wrong_fare', labelKey: 'dispute.reason_wrong_fare', defaultLabel: 'Tarifa incorrecta' },
  { code: 'wrong_route', labelKey: 'dispute.reason_wrong_route', defaultLabel: 'Ruta incorrecta' },
  { code: 'driver_behavior', labelKey: 'dispute.reason_driver_behavior', defaultLabel: 'Comportamiento del conductor' },
  { code: 'vehicle_condition', labelKey: 'dispute.reason_vehicle_condition', defaultLabel: 'Condición del vehículo' },
  { code: 'safety_issue', labelKey: 'dispute.reason_safety_issue', defaultLabel: 'Problema de seguridad' },
  { code: 'unauthorized_charge', labelKey: 'dispute.reason_unauthorized_charge', defaultLabel: 'Cobro no autorizado' },
  { code: 'service_not_rendered', labelKey: 'dispute.reason_service_not_rendered', defaultLabel: 'Servicio no prestado' },
  { code: 'excessive_wait', labelKey: 'dispute.reason_excessive_wait', defaultLabel: 'Espera excesiva' },
  { code: 'lost_item', labelKey: 'dispute.reason_lost_item', defaultLabel: 'Objeto perdido' },
  { code: 'other', labelKey: 'dispute.reason_other', defaultLabel: 'Otro' },
];

const MAX_EVIDENCE_PHOTOS = 4;

// Mirror of the mobile compressImage spec (apps/client/src/lib/compressImage.ts):
// gallery photos are 3–12 MP; several raw uploads over a Cuban 3G link time
// out. ~1600px / q0.7 JPEG → ~150–400 KB each. Canvas re-encode also
// normalizes the MIME to image/jpeg, which always passes the EF whitelist.
const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.7;
// Keep in sync with ALLOWED_MIME['dispute-evidence'] in
// supabase/functions/storage-upload/index.ts.
const EF_ALLOWED_MIME = /^image\/(jpe?g|png|webp|heic|heif|gif)$/i;

interface EvidencePhoto {
  blob: Blob;
  contentType: string;
  ext: string;
  previewUrl: string;
}

async function prepareEvidence(file: File): Promise<EvidencePhoto> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas_unavailable');
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error('encode_failed');
    return { blob, contentType: 'image/jpeg', ext: 'jpg', previewUrl: URL.createObjectURL(blob) };
  } catch {
    // Canvas can't decode some formats (e.g. HEIC outside Safari). Fall back
    // to the raw file when its declared type already passes the EF whitelist.
    if (EF_ALLOWED_MIME.test(file.type)) {
      const ext = (file.type.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
      return { blob: file, contentType: file.type, ext, previewUrl: URL.createObjectURL(file) };
    }
    throw new Error('unsupported_image');
  }
}

export default function RideDisputePage() {
  const { key, ...scope } = useRideHelpScope();
  return <DisputeForm key={key} {...scope} />;
}

function DisputeForm(scope: RideHelpScope) {
  const { t } = useTranslation('rider');
  const { rideId, userId, ride, existing, state, retry } = useRideHelp(scope, (id) => disputeService.getDisputeByRide(id));
  const helpUrl = useRideHelpUrl(rideId);

  const disputesEnabled = useFeatureFlag('formal_disputes_enabled');

  // ── Form state ──
  const [reason, setReason] = useState<DisputeReason | null>(null);
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<EvidencePhoto[]>([]);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Two taps before the page draws "Enviando..." send one dispute.
  const sending = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Revoke preview object URLs on unmount (deterministic, avoids memory
  // pressure if the user picks/removes photos repeatedly).
  const photosRef = useRef<EvidencePhoto[]>([]);
  useEffect(() => { photosRef.current = photos; }, [photos]);
  useEffect(() => () => { photosRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl)); }, []);

  const onFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    // Reset so re-picking the same file fires onChange again.
    e.target.value = '';
    if (files.length === 0) return;
    setFormError(null);
    setProcessingPhotos(true);
    try {
      const room = MAX_EVIDENCE_PHOTOS - photos.length;
      const selected = files.slice(0, Math.max(0, room));
      const prepared: EvidencePhoto[] = [];
      let failed = 0;
      for (const file of selected) {
        try {
          prepared.push(await prepareEvidence(file));
        } catch {
          failed += 1;
        }
      }
      if (prepared.length > 0) {
        setPhotos((prev) => [...prev, ...prepared].slice(0, MAX_EVIDENCE_PHOTOS));
      }
      if (failed > 0) {
        setFormError(t('dispute.invalid_image', { defaultValue: 'Algunas imágenes no son válidas y no se agregaron.' }));
      }
    } finally {
      setProcessingPhotos(false);
    }
  };

  const removePhoto = (index: number) => {
    const target = photos[index];
    if (target) URL.revokeObjectURL(target.previewUrl);
    setPhotos((prev) => prev.filter((_, i) => i !== index));
  };

  const uploadEvidence = async (): Promise<string[]> => {
    if (photos.length === 0) return [];
    const supabase = getSupabaseClient();
    const urls: string[] = [];
    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i]!;
      const fileName = `${Date.now()}_${i}.${photo.ext}`;
      // Path shape required by the EF authz: disputes/{rideId}/{userId}/{file}
      // (uploader's own folder + party to the ride).
      const storagePath = `disputes/${rideId}/${userId}/${fileName}`;
      const fd = new FormData();
      fd.append('file', photo.blob, fileName);
      fd.append('bucket', 'dispute-evidence');
      fd.append('path', storagePath);
      fd.append('contentType', photo.contentType);
      const { data: upRes, error: uploadErr } = await supabase.functions.invoke('storage-upload', { body: fd });
      if (uploadErr) {
        throw new Error(t('dispute.evidence_upload_failed', { defaultValue: 'No se pudo subir la foto {{n}}. Intenta de nuevo.', n: i + 1 }));
      }
      if ((upRes as { error?: string } | null)?.error) {
        throw new Error(String((upRes as { error?: string }).error));
      }
      const { data: urlData } = supabase.storage.from('dispute-evidence').getPublicUrl(storagePath);
      urls.push(urlData.publicUrl);
    }
    return urls;
  };

  const handleSubmit = async () => {
    if (!reason || !description.trim() || !rideId || !userId || sending.current) return;
    sending.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      const evidenceUrls = await uploadEvidence();
      await disputeService.createDispute({
        ride_id: rideId,
        opened_by: userId,
        reason,
        description: description.trim(),
        evidence_urls: evidenceUrls,
      });
      setSubmitted(true);
    } catch (err: unknown) {
      // The ride has a dispute: the one of a try whose answer was lost. Read again, the page shows it.
      if ((err as { code?: string } | null)?.code === '23505') retry();
      else setFormError(getErrorMessage(err, t));
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  // ── Gates (same priority as mobile) ──
  const title = t('dispute.title', { defaultValue: 'Disputa de viaje' });
  const page = (children: React.ReactNode) => <RideHelpPage rideId={rideId} title={title}>{children}</RideHelpPage>;

  const failed = (
    <RideHelpNotice alert title={t('web:ride_detail.error_loading')}>
      <button type="button" className="track-btn track-btn--primary" onClick={retry}>{t('common:retry')}</button>
    </RideHelpNotice>
  );

  if (!userId) return page(state === 'failed' ? failed : <WebSkeletonList count={3} />);
  if (!disputesEnabled) {
    return page(
      <RideHelpNotice
        title={t('dispute.feature_unavailable', { defaultValue: 'Función no disponible' })}
        description={t('dispute.feature_unavailable_desc', { defaultValue: 'Las disputas no están disponibles por ahora.' })}
      >
        {helpUrl && <a href={helpUrl} className="track-btn track-btn--primary">{t('dispute.whatsapp_cta')}</a>}
      </RideHelpNotice>,
    );
  }
  if (state === 'loading') return page(<WebSkeletonList count={3} />);
  if (state === 'failed') return page(failed);
  if (!ride) return page(<RideHelpNotice title={t('web.ride_not_found', { defaultValue: 'Viaje no encontrado' })} />);
  if (submitted) {
    return (
      <RideHelpSent
        rideId={rideId}
        title={t('dispute.submitted', { defaultValue: 'Disputa enviada' })}
        description={t('dispute.submitted_description', { defaultValue: 'Tu disputa ha sido registrada. Te notificaremos cuando haya una actualización.' })}
      />
    );
  }
  // One dispute per ride — check BEFORE the status gate (a disputed ride
  // already has a dispute; its status card lives on the ride detail).
  if (existing) {
    return page(
      <RideHelpNotice
        title={t('dispute.dispute_exists', { defaultValue: 'Ya existe una disputa para este viaje' })}
        description={t('dispute.dispute_exists_desc', { defaultValue: 'Puedes ver su estado en el detalle del viaje.' })}
      />,
    );
  }
  // Mobile only surfaces the dispute CTA for completed rides.
  if (ride.status !== 'completed') {
    return page(
      <RideHelpNotice
        title={t('dispute.not_disputable', { defaultValue: 'Este viaje no se puede disputar' })}
        description={t('dispute.not_disputable_desc', { defaultValue: 'Solo los viajes completados pueden disputarse.' })}
      />,
    );
  }

  const noDetails = !description.trim();
  const missing = !reason && noDetails ? t('web:ride_help.missing_reason_and_details')
    : !reason ? t('web:ride_help.missing_reason')
    : noDetails ? t('web:ride_help.missing_details')
    : null;

  return page(
    <div className="ride-help-form">
      <fieldset className="track-dialog-reasons" disabled={submitting}>
        <legend>{t('dispute.reason_label', { defaultValue: 'Razón de la disputa' })}</legend>
        {REASONS.map(({ code, labelKey, defaultLabel }) => (
          <label key={code}>
            <input type="radio" name="dispute-reason" value={code} checked={reason === code} onChange={() => setReason(code)} />
            {t(labelKey, { defaultValue: defaultLabel })}
          </label>
        ))}
      </fieldset>

      <FormField id="dispute-description" label={t('dispute.description_label', { defaultValue: 'Describe lo que pasó' })}>
        {(control) => (
          <textarea
            {...control}
            className="input-base ride-help-text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('dispute.description_placeholder', { defaultValue: 'Explica con detalle el problema...' })}
          />
        )}
      </FormField>

      <section aria-labelledby="dispute-evidence">
        <h2 id="dispute-evidence" className="track-label">{t('dispute.evidence_label', { defaultValue: 'Evidencia (opcional)' })}</h2>
        <p className="track-text">
          {t('dispute.evidence_hint', { defaultValue: 'Adjunta capturas o fotos como evidencia (máx. {{max}})', max: MAX_EVIDENCE_PHOTOS })}
        </p>
        {photos.length > 0 && (
          <ul className="ride-help-photos">
            {photos.map((p, index) => {
              const name = t('dispute.evidence_photo', { defaultValue: 'Foto de evidencia {{n}}', n: index + 1 });
              return (
                <li key={p.previewUrl}>
                  <img src={p.previewUrl} alt={name} />
                  <button type="button" className="track-btn" onClick={() => removePhoto(index)} disabled={submitting} aria-label={t('web:ride_help.remove_photo', { n: index + 1 })}>
                    {t('common.delete', { defaultValue: 'Eliminar' })}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {photos.length < MAX_EVIDENCE_PHOTOS && (
          <button type="button" className="track-btn track-btn--block" onClick={() => fileInputRef.current?.click()} disabled={processingPhotos || submitting}>
            <PlusIcon size={18} />{' '}
            {processingPhotos ? t('dispute.processing_photo', { defaultValue: 'Procesando…' }) : t('dispute.add_photo', { defaultValue: 'Agregar foto' })}
          </button>
        )}
        <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={onFilesPicked} hidden />
      </section>

      <div>
        {formError && <FormMessage tone="error">{formError}</FormMessage>}
        <FormButton id="dispute-submit" onClick={handleSubmit} disabled={!!missing || submitting || processingPhotos} busy={submitting} missing={missing}>
          {submitting ? t('dispute.submitting', { defaultValue: 'Enviando...' }) : t('dispute.submit', { defaultValue: 'Enviar disputa' })}
        </FormButton>
      </div>
    </div>,
  );
}
