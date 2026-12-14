// "Ya terminé el viaje" (00697). The phone only decides when to show the button: the
// server checks the GPS trail before charging anything.
import type { GeoPoint } from './geo';
import { haversineDistance } from './geo';

/**
 * Same radius driver_finish_ride and update_ride_status_v2 use for an arrival
 * (`v_threshold_m`, 100 in 00537). The driver's far-pin sheet closes at this radius on
 * the promise that the next «Llegué» goes through (TG-78): change both together.
 */
export const FINISH_RIDE_RADIUS_M = 100;

const EARLIER_STEPS = new Set(['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress']);

export interface FinishRideOfferInput {
  status: string;
  rideMode?: string | null;
  driver: GeoPoint | null;
  dropoff: GeoPoint | null;
}

function isUsable(p: GeoPoint): boolean {
  return Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

/** Within FINISH_RIDE_RADIUS_M of the destination, ride not cargo, and the app shows an earlier step. */
export function shouldOfferFinishRide({ status, rideMode, driver, dropoff }: FinishRideOfferInput): boolean {
  if (!EARLIER_STEPS.has(status) || rideMode === 'cargo' || !driver || !dropoff) return false;
  // haversineDistance returns 0 for invalid input; never read that as "arrived".
  if (!isUsable(driver) || !isUsable(dropoff)) return false;
  return haversineDistance(driver, dropoff) <= FINISH_RIDE_RADIUS_M;
}

export interface FinishRideRequestState {
  finish_requested_at?: string | null;
  finish_confirmed_at?: string | null;
  finish_rejected_at?: string | null;
}

/** The driver asked and the passenger has not answered since. */
export function isFinishAwaitingRider(ride: FinishRideRequestState): boolean {
  if (!ride.finish_requested_at) return false;
  const asked = Date.parse(ride.finish_requested_at);
  // The server stays the authority, so a bad timestamp hides the card instead of pinning it.
  if (Number.isNaN(asked)) return false;
  const answered = [ride.finish_confirmed_at, ride.finish_rejected_at]
    .filter((t): t is string => !!t)
    .some((t) => Date.parse(t) >= asked);
  return !answered;
}
