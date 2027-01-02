'use client';
// TG-160: the driver asks the booking customer to confirm an arrival the GPS places 100 to
// 500 m away (parity with the rider app's ArrivalRequestCard). The answer is bound to the
// request UUID (00783); the shown refusal is the server's, never a local flag. Without 00783
// only the old "Sí" works, and a "No" is never presented as saved.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import { rideService } from '@tricigo/api';
import type { RideWithDriver } from '@tricigo/types';
import { riderArrivalPrompt, riderArrivalPromptKey, type ArrivalAnswerResult } from '@tricigo/utils';
import { TrackNotice } from '../TrackNotice';

const STALE_CODES = new Set(['ARRIVAL_REQUEST_CHANGED', 'ARRIVAL_REFUSAL_CHANGED', 'ARRIVAL_REQUEST_ALREADY_ANSWERED']);

interface Props {
  ride: RideWithDriver;
  rideId: string;
  /** Who travels, when the ride is for someone else and the server said the name. */
  passenger?: string | null;
  /** Apply a saved answer to the ride on screen (the page drops it for another request or an older version). */
  onAnswer: (result: ArrivalAnswerResult) => void;
  refresh: () => Promise<void> | void;
}

export function ArrivalRequestCard({ ride, rideId, passenger, onAnswer, refresh }: Props) {
  const { t } = useTranslation('web');
  const prompt = riderArrivalPrompt(ride);
  const promptKey = riderArrivalPromptKey(prompt);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [failure, setFailure] = useState<{ key: string; text: string } | null>(null);
  useEffect(() => { setFailure((f) => (f && f.key !== promptKey ? null : f)); }, [promptKey]);

  if (prompt.kind === 'none') return null;
  const guest = ride.requester_rides_along === false;
  const destination = prompt.kind !== 'legacy' && prompt.target === 'destination';

  const answer = async (confirm: boolean) => {
    if (busyRef.current) return;
    if (prompt.kind === 'legacy' && !confirm) {
      setFailure({ key: promptKey, text: t('track.arrival_no_not_sent') });
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const result = await rideService.respondDriverArrival(rideId, {
        requestId: prompt.kind === 'legacy' ? null : prompt.requestId,
        confirm,
        reversesRejectionId: prompt.kind === 'rejected' ? prompt.rejectionId : null,
      });
      if (!result.legacy) onAnswer(result);
      await refresh();
    } catch (err) {
      const code = (err as { code?: string }).code ?? '';
      if (STALE_CODES.has(code)) {
        setFailure({ key: promptKey, text: t('track.arrival_request_changed') });
        await refresh();
      } else if (code === 'ARRIVAL_RESPONSE_UNAVAILABLE') {
        setFailure({ key: promptKey, text: t('track.arrival_no_not_sent') });
      } else {
        setFailure({ key: promptKey, text: t('track.arrival_answer_failed') });
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  // Who booked for someone else is at neither place: the question is about the passenger (TG-10).
  const title = !guest
    ? (destination ? t('track.arrival_destination_title') : t('track.gps_check_title', { defaultValue: '¿Tu conductor está aquí?' }))
    : !destination ? t('guest_ride.arrival_title')
    : passenger ? t('track.finish_title_guest', { name: passenger })
    : t('track.finish_title_ride');
  const body = guest
    ? (destination ? t('guest_ride.confirm_destination') : t('guest_ride.confirm_arrival'))
    : destination ? null : t('track.gps_check_body', {
      driverName: ride.driver_name ?? t('track.your_driver', { defaultValue: 'Tu conductor' }),
      distance: ride.gps_check_distance_m ?? '?',
    });
  const yesLabel = guest
    ? (destination ? t('guest_ride.destination_yes') : t('guest_ride.arrival_yes'))
    : destination ? t('track.arrival_destination_yes') : t('track.gps_check_yes', { defaultValue: 'Sí, lo veo' });
  const noLabel = guest
    ? t('guest_ride.arrival_no')
    : destination ? t('track.arrival_destination_no') : t('track.gps_check_no', { defaultValue: 'No lo veo' });

  return (
    <TrackNotice
      testId="arrival-request-card"
      role="alert"
      title={title}
      actions={(
        <>
          <button type="button" className="track-btn track-btn--primary" disabled={busy} onClick={() => { void answer(true); }}>{yesLabel}</button>
          {prompt.kind !== 'rejected' && (
            <button type="button" className="track-btn" disabled={busy} onClick={() => { void answer(false); }}>{noLabel}</button>
          )}
        </>
      )}
    >
      {body && <p>{body}</p>}
      {prompt.kind === 'rejected' && (
        <p role="status">
          {guest ? t('guest_ride.arrival_refusal_saved')
            : destination ? t('track.arrival_refusal_saved_destination')
            : t('track.arrival_refusal_saved_pickup')}
        </p>
      )}
      {failure && failure.key === promptKey && <p role="alert" className="track-error">{failure.text}</p>}
    </TrackNotice>
  );
}
