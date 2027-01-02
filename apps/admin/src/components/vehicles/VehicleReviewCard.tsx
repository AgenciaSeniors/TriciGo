'use client';

// ============================================================
// TriciGo Admin — one driver's vehicle, and its review (00745)
//
// Used by the queue (/vehicle-review) and by the "Vehículos" section of /drivers/[id]. It shows the
// vehicle, its documents, the driver's license, the other accounts with the same plate, and the
// decision the reviewer can take: approve or reject a vehicle in review, or confirm the plate of an
// approved one. A decision is bound to the card's review_token: when the server says the vehicle
// changed meanwhile (vehicle_changed), the parent loads the list again.
// ============================================================

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Bike, Car, CheckCircle2, Clock, ExternalLink, FileText, FileX, Package, XCircle } from 'lucide-react';
import {
  AppError,
  adminService,
  vehicleReviewService,
  type VehicleReviewCard as VehicleCard,
  type VehicleReviewDocument,
  type VehicleReviewLicense,
} from '@tricigo/api';
import type { DriverStatus, VehicleReviewStatus } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n';
import { useToast } from '@/components/ui/AdminToast';
import { isReasonValid } from '@/lib/actionReason';
import { formatAdminDate } from '@/lib/formatDate';
import { VEHICLE_TYPE_LABEL, labelFor } from '@/lib/labels';
import { isOpsStaleError, opsErrorMessage } from '@/lib/opsErrors';

/**
 * Signed URLs of the documents the cards show, by storage path: a URL, null when it could not be
 * signed, absent while it is being signed.
 */
export type VehicleDocumentUrls = Readonly<Record<string, string | null>>;

type Doc = VehicleReviewDocument | VehicleReviewLicense;

/** The newest document of each type (the server sends them newest first; sorted again to be sure). */
function newestByType(documents: readonly VehicleReviewDocument[]): Map<string, VehicleReviewDocument> {
  const sorted = [...documents].sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at));
  const out = new Map<string, VehicleReviewDocument>();
  for (const doc of sorted) if (!out.has(doc.document_type)) out.set(doc.document_type, doc);
  return out;
}

/** The storage paths a card shows: its newest document of each type and the driver's license. */
function shownPaths(card: VehicleCard): string[] {
  const paths = [...newestByType(card.documents).values()].map((d) => d.storage_path);
  if (card.license) paths.push(card.license.storage_path);
  return paths;
}

/**
 * Signs the documents of every card in one request, each time the list is loaded (a signed URL
 * lasts an hour). URLs already signed stay while the new ones arrive.
 */
export function useVehicleDocumentUrls(cards: readonly VehicleCard[] | null): VehicleDocumentUrls {
  const [urls, setUrls] = useState<VehicleDocumentUrls>({});
  useEffect(() => {
    const paths = [...new Set((cards ?? []).flatMap(shownPaths))];
    if (paths.length === 0) return;
    let cancelled = false;
    adminService.getDocumentUrls(paths).then(
      (byPath) => {
        if (cancelled) return;
        setUrls((prev) => ({ ...prev, ...Object.fromEntries(paths.map((p) => [p, byPath[p] ?? null])) }));
      },
      () => {
        if (cancelled) return;
        setUrls((prev) => ({ ...prev, ...Object.fromEntries(paths.map((p) => [p, null])) }));
      },
    );
    return () => {
      cancelled = true;
    };
  }, [cards]);
  return urls;
}

/** Refusals that mean the card no longer matches the vehicle: shown, then the list is loaded again. */
const RELOAD_CODES = new Set(['driver_in_review', 'invalid_transition', 'vehicle_not_found']);

const DRIVER_STATUS_KEY: Record<DriverStatus, string> = {
  pending_verification: 'drivers.status_pending',
  under_review: 'drivers.status_in_review',
  approved: 'drivers.status_approved',
  rejected: 'drivers.status_rejected',
  suspended: 'drivers.status_suspended',
};

const REVIEW_STATUS_KEY: Record<VehicleReviewStatus, string> = {
  pending: 'vehicle_review.status_pending',
  approved: 'vehicle_review.status_approved',
  rejected: 'vehicle_review.status_rejected',
};

const CHIP = 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-11 font-medium';
const TONE = {
  pending: 'bg-amber-500/10 text-amber-800 dark:text-amber-400',
  approved: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  rejected: 'bg-red-500/10 text-red-700 dark:text-red-400',
  primary: 'bg-primary-500/10 text-primary-700 dark:text-primary-400',
  muted: 'bg-surface-sunken text-ink-muted',
} as const;

function vehicleIcon(type: string) {
  if (type === 'moto' || type === 'triciclo') return Bike;
  if (type === 'auto' || type === 'confort') return Car;
  return Package;
}

function isPdf(doc: Doc): boolean {
  return doc.mime_type === 'application/pdf' || doc.storage_path.toLowerCase().endsWith('.pdf');
}

function DocumentTile({
  label,
  doc,
  url,
  required,
  onPicture,
}: {
  label: string;
  doc: Doc | undefined;
  /** undefined while signing, null when it could not be signed. */
  url: string | null | undefined;
  required: boolean;
  /** The picture of this link is on the screen. */
  onPicture?: (url: string) => void;
}) {
  const { t } = useTranslation('admin');
  const rejectionReason = doc && 'rejection_reason' in doc && !doc.is_verified ? doc.rejection_reason : null;
  const rejected = !!rejectionReason;
  // A signed link can still lead to no picture (the file is gone, the link expired). A new link tries again.
  const [failed, setFailed] = useState<string | null>(null);
  const state = !doc
    ? { text: t('vehicle_review.doc_missing'), tone: required ? TONE.rejected : TONE.muted }
    : doc.is_verified
      ? { text: t('vehicle_review.doc_verified'), tone: TONE.approved }
      : rejected
        ? { text: t('vehicle_review.doc_rejected'), tone: TONE.rejected }
        : { text: t('vehicle_review.doc_unverified'), tone: TONE.muted };

  let preview: ReactNode;
  if (!doc) {
    preview = (
      <div className="flex h-24 items-center justify-center rounded-md border border-dashed border-line bg-surface-sunken text-ink-subtle">
        <FileX className="h-4 w-4" aria-hidden="true" />
      </div>
    );
  } else if (url === undefined) {
    preview = (
      <div className="flex h-24 items-center justify-center rounded-md bg-surface-sunken text-ink-subtle">
        <Clock className="h-4 w-4 animate-spin" aria-hidden="true" />
      </div>
    );
  } else if (url === null || url === failed) {
    preview = (
      <div className="flex h-24 items-center justify-center rounded-md bg-red-500/5 text-11 text-red-700 dark:text-red-400">
        {t('vehicle_review.doc_load_error')}
      </div>
    );
  } else if (isPdf(doc)) {
    preview = (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex h-24 flex-col items-center justify-center gap-1.5 rounded-md border border-line bg-surface-sunken text-11 font-medium text-primary-700 hover:underline dark:text-primary-400"
      >
        <FileText className="h-5 w-5" aria-hidden="true" />
        <span className="inline-flex items-center gap-1">
          {t('vehicle_review.doc_open')}
          <ExternalLink className="h-3 w-3" aria-hidden="true" />
        </span>
      </a>
    );
  } else {
    preview = (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
        <img
          src={url}
          alt={label}
          onLoad={() => onPicture?.(url)}
          onError={() => setFailed(url)}
          className="h-24 w-full rounded-md object-cover transition-opacity hover:opacity-80"
        />
      </a>
    );
  }

  return (
    <div className="min-w-0 rounded-lg border border-line p-2">
      <div className="mb-1.5 flex flex-wrap items-start justify-between gap-1.5">
        <p className="min-w-0 break-words text-11.5 font-medium leading-tight text-ink">{label}</p>
        <span className={`inline-flex shrink-0 items-center rounded-full px-1.5 py-0.5 text-10 font-medium ${state.tone}`}>
          {state.text}
        </span>
      </div>
      {preview}
      {doc && <p className="mt-1 text-10.5 text-ink-subtle">{formatAdminDate(doc.uploaded_at)}</p>}
      {rejectionReason && <p className="mt-0.5 text-10.5 text-red-700 dark:text-red-400">{rejectionReason}</p>}
    </div>
  );
}

interface VehicleReviewCardProps {
  card: VehicleCard;
  urls: VehicleDocumentUrls;
  /** drivers.review: approve, reject, confirm a plate. The server refuses on its own for anyone else. */
  canReview: boolean;
  /** The driver block and his license. Off on the driver's own page, which shows both. */
  showDriver?: boolean;
  /** After a decision, or when the server said the card is out of date: load the list again. */
  onChanged: () => Promise<void> | void;
}

export function VehicleReviewCard({ card, urls, canReview, showDriver = true, onChanged }: VehicleReviewCardProps) {
  const { t } = useTranslation('admin');
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  // 00856: the Moto Deportiva mark, decided on its own once the vehicle is approved.
  const [sportBusy, setSportBusy] = useState(false);
  const [sportRejecting, setSportRejecting] = useState(false);
  const [sportReason, setSportReason] = useState('');
  const [photoShown, setPhotoShown] = useState<string | null>(null);

  const docs = useMemo(() => newestByType(card.documents), [card.documents]);
  const photo = docs.get('vehicle_photo');
  const registration = docs.get('vehicle_registration');
  const operatingLicense = docs.get('operating_license');
  const urlOf = (doc: Doc | null | undefined) => (doc ? urls[doc.storage_path] : undefined);
  const removed = card.removed_at !== null;
  const driverReviewable = card.driver.status === 'approved' || card.driver.status === 'suspended';
  // An approved vehicle whose real plate is not confirmed: approving it again confirms the plate.
  const confirming = card.review_status === 'approved' && card.plate_to_confirm;
  const reviewable = !removed && driverReviewable && (card.review_status === 'pending' || confirming);
  // The server approves a vehicle only with its photo and its circulación (vehicle_documents_missing);
  // a bicycle, only with its photo (TG-4, 00782).
  const isBicycle = card.type === 'bicicleta';
  const missingDocs = card.review_status === 'pending' && (!photo || (!isBicycle && !registration));
  // A motor vehicle needs the driver's newest license, verified: a cyclist was approved without one,
  // and an older license does not stand in for a newer one (00782, driver_license_missing).
  const missingLicense = card.review_status === 'pending' && !isBicycle && !card.license?.is_verified;

  const typeLabel = labelFor(t, VEHICLE_TYPE_LABEL, card.type);
  const plateText = card.has_plate ? card.plate_number : t('vehicle_review.no_plate');
  const Icon = vehicleIcon(card.type);
  const driverName = card.driver.full_name?.trim() || t('vehicle_review.no_name');

  // Close the reject panel when the card is replaced by a newer version of the vehicle.
  useEffect(() => {
    setRejecting(false);
    setSportRejecting(false);
  }, [card.review_token]);

  // A reload that fails leaves the parent's list as it was; it is not this decision's error.
  const reloadList = async () => {
    try {
      await onChanged();
    } catch {
      // The parent keeps its own state.
    }
  };

  const fail = async (err: unknown) => {
    const reload = isOpsStaleError(err) || (err instanceof AppError && RELOAD_CODES.has(err.code));
    showToast(reload ? 'warning' : 'error', opsErrorMessage(err, t), reload ? 8000 : undefined);
    if (reload) await reloadList();
  };

  const approve = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await vehicleReviewService.review(card, 'approve');
      showToast(
        'success',
        confirming
          ? t('vehicle_review.toast_plate_confirmed')
          : result.chosen
            ? t('vehicle_review.toast_approved_chosen')
            : t('vehicle_review.toast_approved'),
      );
      await reloadList();
    } catch (err) {
      await fail(err);
    } finally {
      setBusy(false);
    }
  };

  const reject = async () => {
    const text = reason.trim();
    if (busy || text.length < 3) return;
    setBusy(true);
    try {
      await vehicleReviewService.review(card, 'reject', text);
      showToast('success', t('vehicle_review.toast_rejected'));
      setRejecting(false);
      setReason('');
      await reloadList();
    } catch (err) {
      await fail(err);
    } finally {
      setBusy(false);
    }
  };

  // The server approves the mark only with a photo of the moto (vehicle_photo_missing), and nobody approves
  // one they cannot see: until the picture is on the card, or when it could not be opened. A PDF has no
  // picture here, only its link.
  const sportPhotoMissing = !photo;
  const photoUrl = urlOf(photo);
  const sportPhotoSeen = !!photo && !!photoUrl && (isPdf(photo) || photoShown === photoUrl);
  const sportReviewable = !removed && card.sport_status === 'pending' && card.review_status === 'approved';
  const decideSport = async (decision: 'approve' | 'reject') => {
    const text = sportReason.trim();
    if (sportBusy || (decision === 'reject' && text.length < 3)) return;
    setSportBusy(true);
    try {
      await vehicleReviewService.reviewSport(card, decision, decision === 'reject' ? text : null);
      showToast('success', decision === 'approve' ? t('vehicle_review.toast_sport_approved') : t('vehicle_review.toast_sport_rejected'));
      setSportRejecting(false);
      setSportReason('');
      await reloadList();
    } catch (err) {
      await fail(err);
    } finally {
      setSportBusy(false);
    }
  };
  const sportText = card.sport_status === 'approved'
    ? t('vehicle_review.sport_approved')
    : card.sport_status === 'pending'
      ? t('vehicle_review.sport_pending')
      : card.sport_status === 'rejected'
        ? card.sport_reason
          ? t('vehicle_review.sport_rejected_reason', { reason: card.sport_reason })
          : t('vehicle_review.sport_rejected')
        : null;

  const statusText =
    card.review_status === 'rejected' && card.review_reason
      ? t('vehicle_review.status_rejected_reason', { reason: card.review_reason })
      : t(REVIEW_STATUS_KEY[card.review_status]);

  return (
    <article
      aria-label={`${typeLabel} ${plateText}`}
      className={`rounded-xl border p-4 ${removed ? 'border-line bg-surface-sunken/40' : 'border-line bg-surface-elevated'}`}
    >
      {/* Vehicle */}
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <div className="flex min-w-0 flex-[1_1_9rem] items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-500/10 text-primary-700 dark:text-primary-400">
            <Icon className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-sm font-semibold text-ink">
              {[typeLabel, `${card.make} ${card.model}`.trim()].filter(Boolean).join(' · ')}
            </p>
            <p className="text-xs text-ink-muted">
              {/* A bicycle has no year and no seats (00782 keeps both at 0): neither is shown. */}
              {(isBicycle
                ? [card.color]
                : [String(card.year), card.color, t('vehicle_review.capacity', { n: card.capacity })])
                .concat(card.accepts_cargo ? [t('vehicle_review.accepts_cargo')] : [])
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
        </div>
        <div className="ml-auto text-right">
          <p className={`font-mono text-sm font-semibold ${card.has_plate ? 'text-ink' : 'text-ink-muted'}`}>{plateText}</p>
          {card.plate_confirmed && (
            <p className="inline-flex items-center gap-1 text-10.5 text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
              {t('vehicle_review.plate_confirmed')}
            </p>
          )}
        </div>
      </div>

      {/* Status and badges */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className={`${CHIP} ${TONE[card.review_status]}`}>{statusText}</span>
        {card.is_active && <span className={`${CHIP} ${TONE.primary}`}>{t('vehicle_review.chosen')}</span>}
        {sportText && (
          <span
            data-testid="sport-chip"
            className={`${CHIP} ${card.sport_status === 'approved' ? TONE.approved : card.sport_status === 'pending' ? TONE.pending : TONE.rejected}`}
          >
            {sportText}
          </span>
        )}
        {card.plate_to_confirm && (
          <span className={`${CHIP} ${TONE.pending}`}>{t('vehicle_review.badge_plate_to_confirm')}</span>
        )}
        {card.same_plate.length > 0 && (
          <span className={`${CHIP} ${TONE.rejected}`}>{t('vehicle_review.badge_plate_repeated')}</span>
        )}
        {removed && (
          <span className={`${CHIP} ${TONE.muted}`}>{t('vehicle_review.removed', { date: formatAdminDate(card.removed_at) })}</span>
        )}
      </div>

      {/* Driver */}
      {showDriver && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-sunken/60 px-3 py-2">
          <div className="min-w-0">
            <Link
              href={`/drivers/${card.driver.id}`}
              title={t('vehicle_review.driver_profile')}
              className="text-sm font-medium text-ink underline-offset-2 hover:underline"
            >
              {driverName}
            </Link>
            <p className="font-mono text-11.5 text-ink-muted" data-tabular>
              {card.driver.phone || '—'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={`${CHIP} ${card.driver.status === 'approved' ? TONE.approved : TONE.pending}`}>
              {t(DRIVER_STATUS_KEY[card.driver.status] ?? 'drivers.status_pending')}
            </span>
          </div>
        </div>
      )}

      {/* A plate to confirm */}
      {confirming && !removed && (
        <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-12 text-amber-800 dark:text-amber-400">
          {t('vehicle_review.plate_to_confirm_hint')}
        </p>
      )}

      {/* Other accounts with the same plate */}
      {card.same_plate.length > 0 && (
        <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 px-3 py-2">
          <p className="text-11 font-semibold uppercase tracking-wide text-red-700 dark:text-red-400">
            {t('vehicle_review.same_plate_title')}
          </p>
          <ul className="mt-1.5 space-y-1.5">
            {card.same_plate.map((other) => (
              <li key={other.vehicle_id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-12.5">
                <Link
                  href={`/drivers/${other.driver_id}`}
                  className="font-medium text-ink underline underline-offset-2 hover:text-primary-700 dark:hover:text-primary-400"
                >
                  {other.full_name?.trim() || t('vehicle_review.no_name')}
                </Link>
                <span className="text-11.5 text-ink-muted">
                  {[
                    t(REVIEW_STATUS_KEY[other.review_status] ?? 'vehicle_review.status_pending'),
                    other.is_active ? t('vehicle_review.same_plate_works_with_it') : null,
                    other.plate_confirmed ? t('vehicle_review.plate_confirmed') : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Documents */}
      <p className="mb-1.5 mt-3 text-11 font-medium uppercase tracking-wider text-ink-muted">
        {t('vehicle_review.documents')}
      </p>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,max(6.5rem,40%)),1fr))] gap-2 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,max(6.5rem,30%)),1fr))]">
        <DocumentTile label={t('vehicle_review.doc_vehicle_photo')} doc={photo} url={urlOf(photo)} required onPicture={setPhotoShown} />
        {!isBicycle && (
          <DocumentTile
            label={card.has_plate ? t('vehicle_review.doc_vehicle_registration') : t('vehicle_review.doc_vehicle_registration_no_plate')}
            doc={registration}
            url={urlOf(registration)}
            required
          />
        )}
        {operatingLicense && (
          <DocumentTile
            label={t('vehicle_review.doc_operating_license')}
            doc={operatingLicense}
            url={urlOf(operatingLicense)}
            required={false}
          />
        )}
        {/* A bicycle needs no driver's license (TG-4): its tile shows only when one is on file, never as missing. */}
        {showDriver && (!isBicycle || card.license) && (
          <DocumentTile
            label={t('vehicle_review.doc_drivers_license')}
            doc={card.license ?? undefined}
            url={urlOf(card.license)}
            required={!isBicycle}
          />
        )}
      </div>

      {/* Dates */}
      <p className="mt-3 text-11 text-ink-subtle">
        {[
          t('vehicle_review.added_at', { date: formatAdminDate(card.created_at) }),
          card.reviewed_at ? t('vehicle_review.reviewed_at', { date: formatAdminDate(card.reviewed_at) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>

      {/* A vehicle in review of a driver who is in review himself is approved with his profile. */}
      {!removed && !driverReviewable && card.review_status === 'pending' && (
        <p className="mt-2 text-12 text-ink-muted">{t('vehicle_review.review_with_profile')}</p>
      )}

      {/* Decision */}
      {canReview && reviewable && (
        <div className="mt-3 border-t border-line pt-3">
          {missingDocs && (
            <p className="mb-2 text-12 text-red-700 dark:text-red-400">
              {card.has_plate ? t('vehicle_review.docs_missing_hint') : t('vehicle_review.docs_missing_hint_no_plate')}
            </p>
          )}
          {missingLicense && (
            <p className="mb-2 text-12 text-red-700 dark:text-red-400">{t('vehicle_review.license_missing_hint')}</p>
          )}
          {!rejecting ? (
            <div className="flex flex-wrap justify-end gap-2">
              {!confirming && (
                <button
                  type="button"
                  onClick={() => setRejecting(true)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-12.5 font-medium text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('vehicle_review.reject')}
                </button>
              )}
              <button
                type="button"
                onClick={() => void approve()}
                disabled={busy || missingDocs || missingLicense}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-12.5 font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {busy ? t('vehicle_review.saving') : confirming ? t('vehicle_review.confirm_plate') : t('vehicle_review.approve')}
              </button>
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
              <label className="flex flex-col gap-1">
                <span className="text-12.5 font-medium text-ink">{t('vehicle_review.reject_title')}</span>
                <textarea
                  aria-label={t('vehicle_review.reject_title')}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  rows={2}
                  maxLength={500}
                  disabled={busy}
                  placeholder={t('vehicle_review.reject_placeholder')}
                  className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 text-13 text-ink placeholder:text-ink-subtle focus:border-red-500 focus:outline-none"
                />
                <span className="text-11 text-ink-muted">{t('vehicle_review.reject_hint')}</span>
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRejecting(false)}
                  disabled={busy}
                  className="rounded-lg px-3 py-1.5 text-12.5 font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink disabled:opacity-50"
                >
                  {t('vehicle_review.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void reject()}
                  disabled={busy || !isReasonValid(reason)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-12.5 font-medium text-white transition-colors hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {busy ? t('vehicle_review.saving') : t('vehicle_review.reject_confirm')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 00856: the Moto Deportiva mark, once the moto itself is approved. */}
      {canReview && sportReviewable && (
        <div className="mt-3 border-t border-line pt-3" data-testid="sport-review">
          <p className="mb-2 text-12 text-ink-muted">{t('vehicle_review.sport_review_hint')}</p>
          {sportPhotoMissing && (
            <p className="mb-2 text-12 font-medium text-amber-800 dark:text-amber-400">{t('vehicle_review.sport_photo_missing')}</p>
          )}
          {!sportRejecting ? (
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setSportRejecting(true)}
                disabled={sportBusy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/30 px-3 py-1.5 text-12.5 font-medium text-red-700 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
              >
                <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                {t('vehicle_review.sport_reject')}
              </button>
              <button
                type="button"
                onClick={() => void decideSport('approve')}
                disabled={sportBusy || !sportPhotoSeen}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-12.5 font-medium text-white transition-colors hover:bg-emerald-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                {sportBusy ? t('vehicle_review.saving') : t('vehicle_review.sport_approve')}
              </button>
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-red-500/20 bg-red-500/5 p-3">
              <label className="flex flex-col gap-1">
                <span className="text-12.5 font-medium text-ink">{t('vehicle_review.sport_reject_title')}</span>
                <textarea
                  aria-label={t('vehicle_review.sport_reject_title')}
                  value={sportReason}
                  onChange={(e) => setSportReason(e.target.value)}
                  rows={2}
                  maxLength={500}
                  disabled={sportBusy}
                  className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 text-13 text-ink placeholder:text-ink-subtle focus:border-red-500 focus:outline-none"
                />
                <span className="text-11 text-ink-muted">{t('vehicle_review.sport_reject_hint')}</span>
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSportRejecting(false)}
                  disabled={sportBusy}
                  className="rounded-lg px-3 py-1.5 text-12.5 font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink disabled:opacity-50"
                >
                  {t('vehicle_review.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void decideSport('reject')}
                  disabled={sportBusy || !isReasonValid(sportReason)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-12.5 font-medium text-white transition-colors hover:bg-red-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {sportBusy ? t('vehicle_review.saving') : t('vehicle_review.reject_confirm')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
