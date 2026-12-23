'use client';

// ============================================================
// Web lost-item report — mirror of apps/client/app/ride/lost-item/[rideId].tsx
// (PASS2 PR-J: close the web↔app parity gap for lost & found).
//
// Same fields and submit path as mobile: category picker (8
// LostItemCategory values) + required description, submit via
// lostItemService.reportLostItem (shared @tricigo/api service, photo_urls
// stays [] — mobile doesn't attach photos here either).
//
// Gating mirrors mobile: feature flag `lost_and_found_enabled`, ride must
// be `completed` with a driver, and only one active report per ride.
// Mobile receives driverId via query param; the web resolves it from the
// ride itself (ride.driver_user_id) which is more robust for shared links.
// ============================================================

import { useRef, useState } from 'react';
import { lostItemService, useFeatureFlag } from '@tricigo/api';
import { useTranslation } from '@tricigo/i18n/web';
import { getErrorMessage } from '@tricigo/utils';
import type { LostItemCategory } from '@tricigo/types';
import { WebSkeletonList } from '@/components/WebSkeleton';
import { ChoiceMark } from '@/components/ui/ChoiceMark';
import { FormButton, FormField, FormMessage } from '@/components/FormField';
import { useRideHelpUrl } from '@/lib/useRideHelpUrl';
import { RideHelpNotice, RideHelpPage, RideHelpSent, useRideHelp } from '../RideHelp';

// Each category with its key in the shared `rider` namespace (es/en/pt) and
// the Spanish default, which matches packages/i18n/src/locales/es/rider.json.
// Emojis replace the mobile Ionicons (web pages use emoji icons).
const CATEGORIES: { key: LostItemCategory; emoji: string; labelKey: string; defaultLabel: string }[] = [
  { key: 'phone', emoji: '📱', labelKey: 'lost_found.category_phone', defaultLabel: 'Teléfono' },
  { key: 'wallet', emoji: '👛', labelKey: 'lost_found.category_wallet', defaultLabel: 'Billetera' },
  { key: 'bag', emoji: '🎒', labelKey: 'lost_found.category_bag', defaultLabel: 'Bolso / Mochila' },
  { key: 'clothing', emoji: '👕', labelKey: 'lost_found.category_clothing', defaultLabel: 'Ropa' },
  { key: 'electronics', emoji: '💻', labelKey: 'lost_found.category_electronics', defaultLabel: 'Electrónicos' },
  { key: 'documents', emoji: '📄', labelKey: 'lost_found.category_documents', defaultLabel: 'Documentos' },
  { key: 'keys', emoji: '🔑', labelKey: 'lost_found.category_keys', defaultLabel: 'Llaves' },
  { key: 'other', emoji: '❓', labelKey: 'lost_found.category_other', defaultLabel: 'Otro' },
];

export default function RideLostItemPage() {
  const { t } = useTranslation('rider');
  const { rideId, userId, ride, existing, state, retry } = useRideHelp((id) => lostItemService.getLostItemByRide(id));
  const helpUrl = useRideHelpUrl(rideId);

  const lostFoundEnabled = useFeatureFlag('lost_and_found_enabled');

  // ── Form state ──
  const [category, setCategory] = useState<LostItemCategory | null>(null);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Two taps before the page draws "Enviando..." send one report.
  const sending = useRef(false);
  const [submitted, setSubmitted] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = async () => {
    if (!category || !description.trim() || !rideId || !userId || !ride?.driver_user_id || sending.current) return;
    sending.current = true;
    setSubmitting(true);
    setFormError(null);
    try {
      await lostItemService.reportLostItem({
        ride_id: rideId,
        reporter_id: userId,
        driver_id: ride.driver_user_id,
        description: description.trim(),
        category,
        photo_urls: [],
      });
      setSubmitted(true);
    } catch (err: unknown) {
      // Mirror the mobile duplicate handling (unique report per ride).
      const errObj = err as Record<string, unknown> | null;
      if (typeof errObj?.message === 'string' && (errObj.message.includes('duplicate') || errObj?.code === '23505')) {
        setFormError(t('lost_found.already_reported', { defaultValue: 'Ya existe un reporte activo para este viaje' }));
      } else {
        setFormError(getErrorMessage(err));
      }
    } finally {
      sending.current = false;
      setSubmitting(false);
    }
  };

  // ── Gates (same priority as mobile) ──
  const title = t('lost_found.report_item', { defaultValue: 'Reportar objeto perdido' });
  const page = (children: React.ReactNode) => <RideHelpPage rideId={rideId} title={title}>{children}</RideHelpPage>;
  const failed = (
    <RideHelpNotice alert title={t('web:ride_detail.error_loading')}>
      <button type="button" className="track-btn track-btn--primary" onClick={retry}>{t('common:retry')}</button>
    </RideHelpNotice>
  );

  if (!userId) return page(state === 'failed' ? failed : <WebSkeletonList count={3} />);
  if (!lostFoundEnabled) {
    return page(
      <RideHelpNotice
        title={t('dispute.feature_unavailable', { defaultValue: 'Función no disponible' })}
        description={t('lost_found.feature_unavailable_desc', { defaultValue: 'Los reportes de objetos perdidos no están disponibles por ahora.' })}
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
        title={t('lost_found.submitted', { defaultValue: 'Reporte enviado' })}
        description={t('lost_found.submitted_desc', { defaultValue: 'Se notificó al conductor. Te avisaremos cuando responda.' })}
      />
    );
  }
  // One active report per ride.
  if (existing) {
    return page(
      <RideHelpNotice
        title={t('lost_found.already_reported', { defaultValue: 'Ya existe un reporte activo para este viaje' })}
        description={t('lost_found.already_reported_desc', { defaultValue: 'Puedes ver su estado en el detalle del viaje.' })}
      />,
    );
  }
  // Mobile only surfaces the lost-item CTA for completed rides with a driver.
  if (ride.status !== 'completed' || !ride.driver_user_id) {
    return page(
      <RideHelpNotice
        title={t('lost_found.not_reportable', { defaultValue: 'No se puede reportar un objeto perdido para este viaje' })}
        description={t('lost_found.not_reportable_desc', { defaultValue: 'Solo los viajes completados con conductor asignado admiten reportes.' })}
      />,
    );
  }

  const noDescription = !description.trim();
  const missing = !category && noDescription ? t('lost_found.missing_category_and_description')
    : !category ? t('lost_found.missing_category')
    : noDescription ? t('lost_found.missing_description')
    : null;

  return page(
    <div className="ride-help-form">
      <div role="group" aria-labelledby="lost-item-category">
        <h2 id="lost-item-category" className="track-label">{t('lost_found.category_label', { defaultValue: 'Categoría' })}</h2>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, max(6rem, calc((100% - 3 * 0.6rem) / 4))), 1fr))', gap: '0.6rem' }}>
          {CATEGORIES.map((c) => (
            <button key={c.key} type="button" className="ride-help-category" onClick={() => setCategory(c.key)} aria-pressed={category === c.key} style={{ minWidth: 0 }}>
              {category === c.key && <ChoiceMark />}
              <span className="ride-help-category-icon" aria-hidden="true">{c.emoji}</span>
              <span style={{ overflowWrap: 'anywhere' }}>{t(c.labelKey, { defaultValue: c.defaultLabel })}</span>
            </button>
          ))}
        </div>
      </div>

      <FormField id="lost-item-description" label={t('lost_found.description_label', { defaultValue: 'Descripción del objeto' })}>
        {(control) => (
          <textarea
            {...control}
            className="input-base ride-help-text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('web:ride_help.item_example')}
          />
        )}
      </FormField>

      <div>
        {formError && <FormMessage tone="error">{formError}</FormMessage>}
        <FormButton id="lost-item-submit" onClick={handleSubmit} disabled={!!missing || submitting} busy={submitting} missing={missing}>
          {submitting ? t('lost_found.submitting', { defaultValue: 'Enviando...' }) : t('lost_found.submit', { defaultValue: 'Enviar reporte' })}
        </FormButton>
      </div>
    </div>,
  );
}
