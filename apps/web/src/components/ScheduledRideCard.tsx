'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from '@tricigo/i18n/web';
import { rideService, serverNowMs } from '@tricigo/api';
import {
  formatScheduledAt, isScheduledRideLive, isWaitingForItsTime, scheduledRideMayMove, SCHEDULED_DETAIL_REFRESH_MS,
} from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { useReadAgain } from '@/hooks/useReadAgain';
import { trackRideCanceled } from '@/lib/rideEvents';
import { ScheduledPriceNotice } from './ScheduledPriceNotice';

const BOX = { padding: '1rem', borderRadius: '0.75rem', border: '1px solid var(--primary)', background: 'var(--bg-card)' } as const;

/**
 * On the detail of a ride booked for later (TG-90): its hour and the way to cancel it for free, until
 * its search opens. From then on it can have a driver, and canceling can cost stars: the live page
 * (/track) says so and cancels it. `onRefresh` reads the ride again without emptying the page.
 */
export function ScheduledRideCard({ ride, onRefresh }: { ride: Ride; onRefresh: () => void }) {
  const { t, i18n } = useTranslation('common');
  const [canceling, setCanceling] = useState(false);
  const [failed, setFailed] = useState(false);
  // The server found a driver on it: true even if the read that follows fails. A later read that
  // shows the ride waiting for its time again (the driver gave it back) clears it.
  const [taken, setTaken] = useState(false);
  const takenAt = useRef<Ride | null>(null);
  // The server cannot cancel it for free (no cancel_scheduled_ride yet): the button goes away.
  const [unavailable, setUnavailable] = useState(false);
  // TG-90 B2: whether the server can keep "it is free", asked before the button is shown. Until it
  // answers (undefined) or when the answer could not be read (null) there is no button and no promise.
  const [freeCancel, setFreeCancel] = useState<boolean | null | undefined>(undefined);
  const waiting = isWaitingForItsTime(ride);
  useEffect(() => {
    if (!waiting || freeCancel === true || freeCancel === false) return;
    let current = true;
    void rideService.canCancelScheduledForFree().then((can) => { if (current) setFreeCancel(can); });
    return () => { current = false; };
  }, [waiting, ride, freeCancel]);
  const live = isScheduledRideLive(ride);
  useEffect(() => {
    if (taken && waiting && takenAt.current && ride !== takenAt.current) {
      takenAt.current = null;
      setTaken(false);
    }
  }, [ride, taken, waiting]);

  useReadAgain(onRefresh, waiting || live);
  useEffect(() => {
    if (!waiting && !live) return;
    const timer = setInterval(() => {
      if (document.visibilityState !== 'hidden' && scheduledRideMayMove(ride, serverNowMs())) onRefresh();
    }, SCHEDULED_DETAIL_REFRESH_MS);
    return () => clearInterval(timer);
  }, [ride, waiting, live, onRefresh]);

  async function cancel() {
    if (!window.confirm(t('schedule.cancel_ask', { defaultValue: '¿Cancelar este viaje programado? Es gratis.' }))) return;
    setCanceling(true);
    setFailed(false);
    try {
      const result = await rideService.cancelScheduledRide(ride.id);
      trackRideCanceled(ride.id, 'rider_canceled', result.ratingImpact);
      onRefresh();
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === 'RIDE_CHANGED') {
        takenAt.current = ride;
        setTaken(true);
      }
      // Closed already (support, or another tab): the detail says how it ended.
      if (code === 'RIDE_CHANGED' || code === 'RIDE_ALREADY_CLOSED') onRefresh();
      else if (code === 'SCHEDULED_CANCEL_UNAVAILABLE') setUnavailable(true);
      else setFailed(true);
    } finally {
      setCanceling(false);
    }
  }

  if (live || (waiting && taken)) {
    const searching = live && ride.status === 'searching';
    const refused = taken && !searching;
    return (
      <div style={BOX}>
        <p role={refused ? 'alert' : undefined} style={{ margin: '0 0 0.75rem', fontSize: '0.875rem', color: 'var(--text-primary)' }}>
          {refused
            ? t('schedule.cancel_refused', { defaultValue: 'No cancelamos nada: un conductor ya tomó tu viaje. Ábrelo para verlo o cancelarlo.' })
            : searching
              ? t('schedule.live_searching', { defaultValue: 'Ya estamos buscando conductor para tu viaje.' })
              : t('schedule.live_taken', { defaultValue: 'Un conductor ya tomó tu viaje.' })}
        </p>
        <Link
          href={`/track/${ride.id}`}
          style={{
            display: 'block', padding: '0.7rem', borderRadius: '0.75rem', background: 'var(--primary)', color: 'var(--on-primary)',
            fontWeight: 600, fontSize: '0.875rem', textAlign: 'center', textDecoration: 'none',
          }}
        >
          {t('schedule.open_live', { defaultValue: 'Ver viaje' })}
        </Link>
      </div>
    );
  }
  if (!waiting || !ride.scheduled_at) return null;

  return (
    <div style={BOX}>
      <p style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        {t('schedule.done_title', { defaultValue: 'Viaje programado' })}
      </p>
      <p style={{ margin: '0.25rem 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
        {t('schedule.detail_body', {
          when: formatScheduledAt(ride.scheduled_at, i18n.language),
          defaultValue: '{{when}}, hora de Cuba. Te avisaremos cuando un conductor acepte.',
        })}
      </p>
      <ScheduledPriceNotice ride={ride} onAnswered={onRefresh} />
      {unavailable || freeCancel === false ? (
        <p role="alert" style={{ margin: 0, fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
          {t('schedule.cancel_unavailable', {
            defaultValue: 'Todavía no puedes cancelar este viaje desde aquí. Escríbenos desde Soporte y lo cancelamos.',
          })}
        </p>
      ) : freeCancel === true ? (
        <button
          type="button"
          onClick={cancel}
          disabled={canceling}
          style={{
            width: '100%', padding: '0.7rem', borderRadius: '0.75rem', border: '1px solid var(--error)',
            background: 'transparent', color: 'var(--error)', fontWeight: 600, fontSize: '0.875rem',
            cursor: canceling ? 'not-allowed' : 'pointer',
          }}
        >
          {canceling ? t('schedule.canceling', { defaultValue: 'Cancelando...' }) : t('schedule.cancel', { defaultValue: 'Cancelar viaje' })}
        </button>
      ) : null}
      {failed && (
        <p role="alert" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--error)' }}>
          {t('schedule.cancel_failed', { defaultValue: 'No pudimos cancelar el viaje. Revisa tu conexión e inténtalo de nuevo.' })}
        </p>
      )}
    </div>
  );
}
