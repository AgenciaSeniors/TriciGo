'use client';

import { useState } from 'react';
import { useTranslation } from '@tricigo/i18n';
import { rideService } from '@tricigo/api';
import { formatScheduledAt, isWaitingForItsTime } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { trackRideCanceled } from '@/lib/rideEvents';

/** On the detail of a ride booked for later (TG-90): its hour, and the way to cancel it. */
export function ScheduledRideCard({ ride, onCanceled }: { ride: Ride; onCanceled: () => void }) {
  const { t, i18n } = useTranslation('common');
  const [canceling, setCanceling] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!isWaitingForItsTime(ride) || !ride.scheduled_at) return null;

  async function cancel() {
    if (!window.confirm(t('schedule.cancel_ask', { defaultValue: '¿Cancelar este viaje programado? Es gratis.' }))) return;
    setCanceling(true);
    setFailed(false);
    try {
      const result = await rideService.cancelRide(ride.id, undefined, 'rider_canceled');
      trackRideCanceled(ride.id, 'rider_canceled', result?.ratingImpact);
      onCanceled();
    } catch (err) {
      // Closed already (support, or another tab): the detail says how it ended.
      if ((err as { code?: string } | null)?.code === 'RIDE_ALREADY_CLOSED') onCanceled();
      else setFailed(true);
    } finally {
      setCanceling(false);
    }
  }

  return (
    <div style={{ padding: '1rem', borderRadius: '0.75rem', border: '1px solid var(--primary)', background: 'var(--bg-card)' }}>
      <p style={{ margin: 0, fontSize: '0.9rem', fontWeight: 700, color: 'var(--text-primary)' }}>
        {t('schedule.done_title', { defaultValue: 'Viaje programado' })}
      </p>
      <p style={{ margin: '0.25rem 0 0.75rem', fontSize: '0.85rem', color: 'var(--text-secondary)' }}>
        {t('schedule.detail_body', {
          when: formatScheduledAt(ride.scheduled_at, i18n.language),
          defaultValue: '{{when}}, hora de Cuba. Empezaremos a buscar conductor poco antes.',
        })}
      </p>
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
      {failed && (
        <p role="alert" style={{ margin: '0.5rem 0 0', fontSize: '0.8rem', color: 'var(--error)' }}>
          {t('schedule.cancel_failed', { defaultValue: 'No pudimos cancelar el viaje. Revisa tu conexión e inténtalo de nuevo.' })}
        </p>
      )}
    </div>
  );
}
