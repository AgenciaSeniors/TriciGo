'use client';

// Cancel a ride from /track/[id], as the app does (TG-131). The page used the
// browser's confirm() and always sent 'rider_canceled', so a rider who canceled
// because she felt unsafe lost rating like anyone else (00486 exempts 'safety').
//
// - With a driver: the app's reason sheet (CancelRideSheet) and what canceling
//   does to the rating, for the reason picked.
// - While searching: only the question, as the app's search screen. Nobody has
//   accepted, so there is no penalty and no reason to ask for.

import { useEffect, useId, useRef, useState } from 'react';
import { rideService } from '@tricigo/api';
import type { RideCancelExpectation } from '@tricigo/api/services/ride';
import { useTranslation } from '@tricigo/i18n/web';
import { cancelPenaltyNotice } from '@tricigo/utils';
import { PASSENGER_CANCELLATION_REASONS, type CancellationRatingImpact, type CancellationReasonCode } from '@tricigo/types';
import { trackRideCanceled } from '@/lib/rideEvents';
import { useOneAtATime } from '@/lib/useOneAtATime';
import { useDialog } from './useDialog';

/** A slow preview must not keep someone from canceling: after this, the impact is "unknown". */
const PREVIEW_TIMEOUT_MS = 5_000;

interface Props {
  rideId: string;
  userId: string;
  status: string;
  expected: RideCancelExpectation;
  /** Whoever cancels does not travel (TG-10). */
  guestRide?: boolean;
  onVersionChanged: () => void;
  onClose: () => void;
  /** The ride is canceled (or was already closed): read it again. */
  onCanceled: () => void;
}

export function CancelRideDialog({ rideId, userId, status, expected, guestRide = false, onVersionChanged, onClose, onCanceled }: Props) {
  const { t } = useTranslation('rider');
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [displayed] = useState(() => ({ ...expected }));
  const searching = displayed.status === 'searching';
  const [reason, setReason] = useState<CancellationReasonCode | null>(null);
  const [impact, setImpact] = useState<CancellationRatingImpact | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // The impact depends on how far the ride got, so a new status asks again.
  useEffect(() => {
    if (searching) return;
    let current = true;
    setImpact(null);
    setPreviewLoading(true);
    const done = (value: CancellationRatingImpact | null) => {
      if (!current) return;
      current = false;
      clearTimeout(timer);
      setImpact(value);
      setPreviewLoading(false);
    };
    const timer = setTimeout(() => done(null), PREVIEW_TIMEOUT_MS);
    rideService.previewCancellationImpact(rideId).then(done, () => done(null));
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [rideId, status, searching]);

  useDialog(dialogRef, onClose, busy);

  const notice = searching ? null : cancelPenaltyNotice({ reason, ratingImpact: impact, previewLoading });
  // Nothing is sent before the rider could read what it does to her rating.
  const canConfirm = !busy && (searching || (reason !== null && notice !== null));

  const oneAtATime = useOneAtATime();
  const confirm = () => oneAtATime(async () => {
    if (!canConfirm) return;
    setBusy(true);
    setFailed(false);
    try {
      const sent = searching ? 'rider_canceled' : reason ?? 'other';
      const canceled = await rideService.cancelRide(rideId, userId, sent, displayed);
      trackRideCanceled(rideId, sent, canceled?.ratingImpact);
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
        onVersionChanged();
        return;
      }
      if ((err as { code?: string } | null)?.code !== 'RIDE_ALREADY_CLOSED') {
        setFailed(true);
        setBusy(false);
        return;
      }
    }
    onCanceled();
  });

  return (
    <div className="track-dialog-backdrop" onClick={() => { if (!busy) onClose(); }}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="track-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id={titleId} className="track-dialog-title">
          {searching ? t('ride.cancel_search_title') : t('ride.cancel_title')}
        </h2>

        {searching ? (
          <p className="track-dialog-text">{t('ride.cancel_search_msg')}</p>
        ) : (
          <>
            {status === 'driver_en_route' && (
              <p className="track-dialog-note">{guestRide ? t('ride.cancel_fee_driver_en_route') : t('ride.cancel_driver_coming')}</p>
            )}
            {status === 'arrived_at_pickup' && (
              <p className="track-dialog-note">{guestRide ? t('ride.cancel_fee_driver_arrived') : t('ride.cancel_driver_waiting')}</p>
            )}
            <fieldset className="track-dialog-reasons" disabled={busy}>
              <legend>{t('ride.cancel_reason_label')}</legend>
              {PASSENGER_CANCELLATION_REASONS.map((code) => (
                <label key={code}>
                  <input type="radio" name="cancel-reason" value={code} checked={reason === code} onChange={() => setReason(code)} />
                  {guestRide && code === 'safety' ? t('web:guest_ride.cancel_reason_safety') : t(`ride.cancel_reason_${code}`)}
                </label>
              ))}
            </fieldset>
            <div aria-live="polite">
              {notice === 'penalized' && (
                <p className="track-dialog-note">
                  <strong>{t('ride.cancel_rating_drop')}</strong>
                  {typeof impact?.stars_before === 'number' && typeof impact.stars_after === 'number' && (
                    <> ★ {impact.stars_before.toFixed(1)} → ★ {impact.stars_after.toFixed(1)}</>
                  )}
                  <br />
                  {t('ride.cancel_rating_caption')}
                </p>
              )}
              {(notice === 'none' || notice === 'none_safety') && (
                <p className="track-dialog-note track-dialog-note--ok">
                  <strong>{t('ride.cancel_no_penalty')}</strong>
                  {notice === 'none_safety' && <><br />{t('ride.cancel_no_penalty_safety')}</>}
                </p>
              )}
              {notice === 'unknown' && <p className="track-dialog-text">{t('ride.cancel_impact_unknown')}</p>}
            </div>
          </>
        )}

        {failed && <p role="alert" className="track-dialog-error">{t('web:track.cancel_failed')}</p>}

        <button type="button" className="track-dialog-btn track-dialog-btn--danger" disabled={!canConfirm} onClick={() => { void confirm(); }}>
          {busy ? t('web:track.canceling') : searching ? t('ride.cancel_search_confirm') : t('ride.cancel_confirm')}
        </button>
        <button type="button" className="track-dialog-btn" disabled={busy} onClick={onClose}>
          {searching ? t('ride.keep_searching') : t('ride.cancel_go_back')}
        </button>
      </div>
    </div>
  );
}
