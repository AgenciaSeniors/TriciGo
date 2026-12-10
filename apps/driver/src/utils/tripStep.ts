/**
 * What each step of the trip says, and which button leads (TG-108).
 *
 * One notice and one main button per step, and a notice only once its fact happened:
 *   - "Llegaste" only after the server took the arrival (arrived_at_pickup, arrived_at_destination).
 *     Before that, with a fresh fix within 100 m, the screen says "Cerca"; with no fix or an old
 *     one it says nothing about where the driver is.
 *   - "Parece que ya llegaste al destino" (Ya terminé el viaje, 00697) is for an app that is behind
 *     the trip: a step before the trip, at the destination. During the trip the step's own button,
 *     "Llegué al destino", is the way on, so the banner is not shown next to it, unless a pending
 *     passenger's stop hides that button.
 *   - The step button stays: the driver can always go on by hand. It steps back to an outline when
 *     the banner leads, or when the step asks "Llegué…" and a fresh fix puts the target more than
 *     500 m away.
 */
import type { LegReading } from './tripLeg';

export interface StepTitle {
  key: string;
  defaultValue: string;
}

export function stepTitle(status: string | null | undefined, leg: Pick<LegReading, 'near'>): StepTitle {
  switch (status) {
    case 'accepted':
      return leg.near
        ? { key: 'trip.title_near_pickup', defaultValue: 'Cerca del pasajero' }
        : { key: 'trip.title_accepted', defaultValue: 'Viaje aceptado' };
    case 'driver_en_route':
      return leg.near
        ? { key: 'trip.title_near_pickup', defaultValue: 'Cerca del pasajero' }
        : { key: 'trip.title_to_pickup', defaultValue: 'Rumbo al pasajero' };
    case 'arrived_at_pickup':
      return { key: 'trip.eta_driver_arrived', defaultValue: 'Llegaste al punto de recogida' };
    case 'in_progress':
      return leg.near
        ? { key: 'trip.title_near_destination', defaultValue: 'Cerca del destino' }
        : { key: 'trip.title_to_destination', defaultValue: 'Rumbo al destino' };
    case 'arrived_at_destination':
      return { key: 'trip.title_at_destination', defaultValue: 'Llegaste al destino' };
    default:
      return { key: 'trip.in_progress', defaultValue: 'Viaje activo' };
  }
}

export interface FinishBannerInput {
  status: string | null | undefined;
  /** shouldOfferFinishRide: an earlier step, not cargo, within 100 m of the destination. */
  offerFinish: boolean;
  gps: LegReading['gps'];
  /** The driver asked to finish and the passenger has not answered: keep the way back. */
  awaitingRider: boolean;
  /** A passenger's stop is still pending: the trip shows the stop's buttons, not "Llegué al destino". */
  pendingStop?: boolean;
}

export function showFinishBanner({ status, offerFinish, gps, awaitingRider, pendingStop = false }: FinishBannerInput): boolean {
  if (awaitingRider) return true;
  return offerFinish && gps === 'ok' && (status !== 'in_progress' || pendingStop);
}

export interface StepEmphasisInput {
  status: string | null | undefined;
  leg: Pick<LegReading, 'far'>;
  finishBannerShown: boolean;
}

export type StepEmphasis = 'primary' | 'secondary';

/** Steps whose button says the driver has arrived somewhere. */
const ARRIVAL_STEPS = new Set(['driver_en_route', 'in_progress']);

export function stepEmphasis({ status, leg, finishBannerShown }: StepEmphasisInput): StepEmphasis {
  if (finishBannerShown) return 'secondary';
  if (status && ARRIVAL_STEPS.has(status) && leg.far) return 'secondary';
  return 'primary';
}
