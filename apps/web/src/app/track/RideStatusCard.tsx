'use client';

// Where the ride is, in one sentence, on /track/[id] and on the shared link.
//
// The page listed the seven steps in a column 500 px tall: on a phone, who is coming, the plate and
// how to reach them were two screens below. Now it says the current step in words, with small bars
// for the rest, as the app's compact stepper does.
//
// The sentence depends on who reads it: the rider, the person who booked the ride for someone else
// (TG-10), or anybody who opened a shared link. Only the first one is being picked up.

import type { ReactNode } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import type { RideStatus } from '@tricigo/types';

export type TrackReader =
  | { kind: 'rider' }
  /** Booked the ride and does not travel. `passenger` is null until the server says the name. */
  | { kind: 'requester'; passenger: string | null }
  /** Opened a shared link: the passenger, their family or whoever receives a package. */
  | { kind: 'viewer' };

const STEPS: readonly RideStatus[] = [
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination', 'completed',
];

function useStatusTexts(status: RideStatus, reader: TrackReader, delivery: boolean): { title: string; hint: string | null } {
  const { t } = useTranslation('web');
  const passenger = reader.kind === 'requester' ? reader.passenger : null;
  switch (status) {
    case 'searching':
      return { title: t('track.step_searching', { defaultValue: 'Buscando conductor' }), hint: null };
    case 'accepted':
      return { title: t('track.step_accepted', { defaultValue: 'Conductor asignado' }), hint: null };
    case 'driver_en_route':
      return {
        title: delivery ? t('track.step_en_route_package')
          : reader.kind === 'rider' ? t('track.step_en_route', { defaultValue: 'En camino a recogerte' })
          : passenger ? t('track.step_en_route_guest', { name: passenger })
          : t('track.step_en_route_pickup'),
        hint: null,
      };
    case 'arrived_at_pickup':
      return {
        title: t('track.step_arrived', { defaultValue: 'El conductor ya llegó' }),
        hint: reader.kind === 'rider' ? t('track.arrived_hint_rider')
          : passenger ? t('track.arrived_hint_guest', { name: passenger })
          : t('track.arrived_hint_pickup'),
      };
    case 'in_progress':
      return {
        title: delivery ? t('rider:delivery_trip.status_in_progress') : t('track.step_in_progress', { defaultValue: 'Viaje en curso' }),
        hint: null,
      };
    case 'arrived_at_destination':
      return { title: t('track.step_at_destination', { defaultValue: 'En destino' }), hint: null };
    default:
      return {
        title: delivery ? t('rider:delivery_trip.completed') : t('track.step_completed', { defaultValue: 'Viaje completado' }),
        hint: null,
      };
  }
}

interface RideStatusCardProps {
  status: RideStatus;
  reader: TrackReader;
  delivery?: boolean;
  /** Minutes, distance or how the search goes. */
  detail?: ReactNode;
  children?: ReactNode;
}

export function RideStatusCard({ status, reader, delivery = false, detail, children }: RideStatusCardProps) {
  const { t } = useTranslation('web');
  const { title, hint } = useStatusTexts(status, reader, delivery);
  const current = STEPS.indexOf(status);
  return (
    <section className="track-card track-status">
      <div className="track-status-steps" aria-hidden="true">
        {STEPS.map((step, i) => <span key={step} data-state={i < current ? 'done' : i === current ? 'current' : undefined} />)}
      </div>
      <p className="track-status-count">{t('track.step_of', { current: current + 1, total: STEPS.length })}</p>
      <h2 className="track-status-title" aria-live="polite">{title}</h2>
      {(detail || hint) && <p className="track-status-detail">{detail || hint}</p>}
      {children}
    </section>
  );
}
