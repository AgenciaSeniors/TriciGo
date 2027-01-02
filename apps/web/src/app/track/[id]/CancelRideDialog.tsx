'use client';

// Cancel a ride from /track/[id], as the app does (TG-131). The page used the
// browser's confirm() and always sent 'rider_canceled', so a rider who canceled
// because she felt unsafe lost rating like anyone else (00486 exempts 'safety').
//
// - With a driver: the app's reason sheet (CancelRideSheet) and what canceling
//   does to the rating, for the reason picked.
// - While searching: only the question, as the app's search screen. Nobody has
//   accepted, so there is no penalty and no reason to ask for.
// - The ride moved on while the question was open (another driver, a new search, the trip started):
//   the answer was about the ride of before, so nothing is canceled and the dialog says so. It used
//   to close by itself, which reads as canceled.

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

const sameRide = (a: RideCancelExpectation, b: RideCancelExpectation) =>
  a.status === b.status && a.driver_id === b.driver_id && a.driver_redispatch_at === b.driver_redispatch_at;

interface Props {
  rideId: string;
  scheduledPriceRise?: boolean;
  userId: string;
  /** The ride as it was when the question opened: what is canceled. */
  expected: RideCancelExpectation;
  /** The ride as it is now. */
  current: RideCancelExpectation;
  /** The ride can still be canceled. */
  cancelable: boolean;
  /** Whoever cancels does not travel (TG-10). */
  guestRide?: boolean;
  /** The server says that the ride is another by now: read it again. */
  onVersionChanged: () => void;
  /** Ask again, about the ride as it is now. */
  onReview: () => void;
  onClose: () => void;
  /** The ride is canceled (or was already closed): read it again. */
  onCanceled: () => void;
}

export function CancelRideDialog({ rideId, userId, scheduledPriceRise, expected, current, cancelable, guestRide = false, onVersionChanged, onReview, onClose, onCanceled }: Props) {
  const { t } = useTranslation('rider');
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const [displayed] = useState(() => ({ ...expected }));
  const { status } = displayed;
  const searching = status === 'searching';
  const [reason, setReason] = useState<CancellationReasonCode | null>(null);
  const [impact, setImpact] = useState<CancellationRatingImpact | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<false | 'failed' | 'unknown' | 'on_board'>(false);
  /** After a failure the impact is read again: without it, she may still cancel. */
  const [previewRound, setPreviewRound] = useState(0);
  /** The server refused: the impact was another by then (TG-507). Nothing was canceled. */
  const [impactChanged, setImpactChanged] = useState(false);
  const [refused, setRefused] = useState(false);
  // While it is sending, the server says whether it canceled the ride of the question.
  const movedOn = !busy && (refused || !sameRide(displayed, current));
  // The server knows another ride and this page has not read it yet: there is nothing new to ask about.
  const reading = movedOn && sameRide(displayed, current);

  useEffect(() => {
    if (searching) return;
    let waiting = true;
    setImpact(null);
    setPreviewLoading(true);
    const done = (value: CancellationRatingImpact | null) => {
      if (!waiting) return;
      waiting = false;
      clearTimeout(timer);
      setImpact(value);
      setPreviewLoading(false);
    };
    const timer = setTimeout(() => done(null), PREVIEW_TIMEOUT_MS);
    // Only a verdict of the server says "free": without one, the impact is unknown.
    rideService.previewCancellationImpact(rideId, undefined, true).then(done, () => done(null));
    return () => {
      waiting = false;
      clearTimeout(timer);
    };
  }, [rideId, searching, previewRound]);

  useDialog(dialogRef, onClose, busy);
  // The button that had the focus is gone.
  useEffect(() => {
    if (movedOn) dialogRef.current?.focus();
  }, [movedOn]);

  const notice = searching ? null : cancelPenaltyNotice({ reason, ratingImpact: impact, previewLoading, scheduledPriceRise });
  // Nothing is sent before the rider could read what it does to her rating.
  const canConfirm = !busy && (searching || (reason !== null && notice !== null));

  const oneAtATime = useOneAtATime();
  const confirm = () => oneAtATime(async () => {
    if (!canConfirm) return;
    setBusy(true);
    setFailed(false);
    setImpactChanged(false);
    try {
      const sent = searching ? 'rider_canceled' : reason ?? 'other';
      // The grace period may end while this is open: the ride is canceled only with the impact that was read.
      const canceled = !searching && impact && sent !== 'safety'
        ? await rideService.cancelRideWithImpact(rideId, sent, displayed, impact)
        : await rideService.cancelRide(rideId, userId, sent, displayed);
      if (canceled && 'changedImpact' in canceled) {
        setImpact(canceled.changedImpact);
        setImpactChanged(true);
        setBusy(false);
        return;
      }
      trackRideCanceled(rideId, sent, canceled?.ratingImpact);
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'RIDE_CANCEL_VERSION_CHANGED') {
        setRefused(true);
        setBusy(false);
        onVersionChanged();
        return;
      }
      // With the parcel of a business in the vehicle, nobody cancels (00873).
      if ((err as { code?: string } | null)?.code === 'PARCEL_ON_BOARD') {
        setFailed('on_board');
        setBusy(false);
        return;
      }
      if ((err as { code?: string } | null)?.code !== 'RIDE_ALREADY_CLOSED') {
        // The answer may be what was lost: the ride says whether it was canceled, and by whom.
        const { refused, ride } = await rideService.readAfterCancelError(rideId, userId, err);
        if (ride?.status !== 'canceled') {
          setFailed(refused || ride ? 'failed' : 'unknown');
          setBusy(false);
          setPreviewRound((round) => round + 1);
          return;
        }
        if (ride.canceled_by === userId) trackRideCanceled(rideId, searching ? 'rider_canceled' : reason ?? 'other', 'unknown');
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

        {movedOn ? (
          <p role="alert" className="track-dialog-note">{cancelable && current.status !== 'in_progress' ? t('web:track.cancel_moved_on') : t('web:track.cancel_too_late')}</p>
        ) : searching ? (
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

        {impactChanged && !movedOn && reason !== 'safety' && (
          <p role="alert" className="track-dialog-error">
            {impact?.rating_penalized ? t('ride.cancel_impact_changed_drop') : t('ride.cancel_impact_changed_free')}
          </p>
        )}
        {failed && !movedOn && <p role="alert" className="track-dialog-error">{failed === 'unknown' ? t('ride.cancel_unconfirmed') : failed === 'on_board' ? t('web:business_shipment.error.picked_up') : t('web:track.cancel_failed')}</p>}

        {movedOn ? cancelable && (
          <button type="button" className="track-dialog-btn track-dialog-btn--danger" disabled={reading} onClick={onReview}>
            {reading ? t('common:loading') : t('web:track.cancel_ask_again')}
          </button>
        ) : (
          <button type="button" className="track-dialog-btn track-dialog-btn--danger" disabled={!canConfirm} onClick={() => { void confirm(); }}>
            {busy ? t('web:track.canceling') : searching ? t('ride.cancel_search_confirm') : t('ride.cancel_confirm')}
          </button>
        )}
        <button type="button" className="track-dialog-btn" disabled={busy} onClick={onClose}>
          {searching && !movedOn ? t('ride.keep_searching') : t('ride.cancel_go_back')}
        </button>
      </div>
    </div>
  );
}
