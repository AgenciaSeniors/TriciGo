// TG-160: one decision for the driver sheet while an arrival waits for the passenger (00783).
//
// The trip row, read through the version gate, is the source of truth for the request UUID, its leg
// and the answer. The gated answer of «Llegué» is kept only to show the wait at once, before the
// next poll brings the row. The manual destination action is shown only when the server's
// eligibility says manual_enabled and eligible for this very request: never from a client flag,
// never because the RPC exists, never from the phone's clock alone.
import type { Ride } from '@tricigo/types';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { ARRIVAL_REQUEST_STATUS, FINISH_RIDE_RADIUS_M, haversineDistance, isArrivalTarget, hasArrivalRequestColumns, usablePosition, type ArrivalTarget } from '@tricigo/utils';

/** What «Llegué» answered when the server gated it (pending_rider_confirmation). */
export interface ArrivalWait {
  rideId: string;
  target: ArrivalTarget | null;
  requestId: string | null;
  answer: 'pending' | 'rejected' | null;
  rejectionId: string | null;
  /** rides.version the gated answer was read at (00731): a later row without the request means the
   *  server cleared it. Null or absent when the server did not say. */
  rideVersion?: number | null;
  /** The dropoff the wait was created for: a row with another destination no longer has this request
   *  (00783 clears it when the destination changes). Absent on waits kept before this field. */
  dropoff?: { latitude: number; longitude: number } | null;
}

/**
 * Whether a later row says the server no longer has the request this wait holds. The row carries the
 * 00783 columns with no request, and either it is at or past the version the gated answer was read
 * at (a full read of that version would carry the request), or its destination is not the one the
 * wait was created for (00783 clears the request with the destination). A row still behind the
 * answer, at the same destination, has only not caught up yet.
 */
function waitClearedByRow(trip: TripFields & Partial<Pick<Ride, 'version'>>, wait: ArrivalWait): boolean {
  if (!hasArrivalRequestColumns(trip)) return false;
  if (typeof wait.rideVersion === 'number' && typeof trip.version === 'number' && trip.version >= wait.rideVersion) return true;
  const was = wait.dropoff ? usablePosition(wait.dropoff.latitude, wait.dropoff.longitude) : null;
  const now = trip.dropoff_location ? usablePosition(trip.dropoff_location.latitude, trip.dropoff_location.longitude) : null;
  if (was && now && (Math.abs(was.latitude - now.latitude) > 1e-7 || Math.abs(was.longitude - now.longitude) > 1e-7)) return true;
  return false;
}

export type DestinationConfirmationState =
  | { kind: 'none' }
  | {
    kind: 'waiting' | 'rejected';
    target: ArrivalTarget;
    requestId: string | null;
    /** «Podrás confirmar la llegada en N s»: only when the server switch is on. */
    guidanceSeconds: number | null;
    /** «El pasajero ya llegó»: only when the server says eligible for this request. */
    manualAvailable: boolean;
  };

type TripFields = Pick<Ride, 'id' | 'status'> & Partial<Pick<Ride, 'dropoff_location' | 'version'>> & Partial<Pick<Ride,
  'gps_override_request_id' | 'gps_override_target' | 'gps_override_rejection_id' | 'gps_override_confirmed_at' | 'gps_override_requested_at'>>;

/**
 * @param remainingS the seconds left of the server's 60 s, already counted down on this phone from
 *   the eligibility answer (see secondsLeft). Null when unknown.
 */
export function destinationConfirmationState(
  trip: TripFields | null | undefined,
  wait: ArrivalWait | null,
  eligibility: DestinationArrivalEligibility | null,
  remainingS: number | null,
  /** The server already refused this request in an earlier read (kept by the caller). */
  refused = false,
): DestinationConfirmationState {
  if (!trip) return { kind: 'none' };
  let target: ArrivalTarget | null = null;
  let requestId: string | null = null;
  let rejected = false;
  const rowHasRequest = hasArrivalRequestColumns(trip) && !!trip.gps_override_request_id;
  if (rowHasRequest) {
    if (!isArrivalTarget(trip.gps_override_target) || trip.gps_override_confirmed_at) return { kind: 'none' };
    target = trip.gps_override_target;
    requestId = trip.gps_override_request_id ?? null;
    rejected = !!trip.gps_override_rejection_id;
  } else if (wait && wait.rideId === trip.id) {
    // The row has not caught up yet, or the server lacks 00783: the gated answer speaks.
    if (trip.gps_override_confirmed_at && !wait.requestId) return { kind: 'none' };
    // A wait without a UUID (gated before 00783) is stale once the row has the 00783 columns: the
    // server has no identified request the passenger could answer, so the sheet stops waiting.
    if (!wait.requestId && hasArrivalRequestColumns(trip)) return { kind: 'none' };
    // A later row cleared the request (a new destination, or a version past the gated answer): the
    // passenger has no question to answer, so the sheet stops waiting and the next tap goes out.
    if (waitClearedByRow(trip, wait)) return { kind: 'none' };
    target = wait.target ?? (trip.status === 'in_progress' ? 'destination' : 'pickup');
    requestId = wait.requestId;
    rejected = wait.answer === 'rejected';
  } else {
    return { kind: 'none' };
  }
  if (trip.status !== ARRIVAL_REQUEST_STATUS[target]) return { kind: 'none' };

  // A refusal the server answered for this request counts even before the trip poll brings the row.
  if (refused && requestId) rejected = true;
  if (eligibility && requestId && eligibility.requestId === requestId
    && (eligibility.answer === 'rejected' || !!eligibility.rejectionId)) rejected = true;
  const forThisRequest = !!eligibility && !!requestId && eligibility.requestId === requestId
    && eligibility.target === 'destination' && target === 'destination';
  const manualAvailable = !rejected && forThisRequest && eligibility!.manualEnabled === true
    && eligibility!.eligible === true && eligibility!.rideStatus === 'in_progress';
  const guidanceSeconds = !rejected && forThisRequest && eligibility!.manualEnabled === true
    && eligibility!.reason === 'too_soon' && remainingS !== null && remainingS > 0 ? remainingS : null;
  return { kind: rejected ? 'rejected' : 'waiting', target, requestId, guidanceSeconds, manualAvailable };
}

/**
 * The server's remaining seconds, counted down on this phone from when the answer arrived (a
 * monotonic-enough difference of two readings of the phone clock; its offset cancels out). Never
 * below zero; at zero the sheet asks the server again instead of unlocking anything itself.
 */
export function secondsLeft(remainingS: number | null, receivedAtMs: number, nowMs: number): number | null {
  if (remainingS === null || !Number.isFinite(remainingS)) return null;
  const elapsed = Math.max(0, (nowMs - receivedAtMs) / 1000);
  return Math.max(0, Math.ceil(remainingS - elapsed));
}

/** The server's widest gated distance (update_ride_status_v2, v_bypass_max_m): beyond it, an ordinary
 *  «Llegué» is refused with too_far_for_bypass, which opens the far-pin confirmation (00537). */
export const ARRIVAL_BYPASS_MAX_M = 500;

/**
 * The phone measures on a sphere (haversine); the server on WGS84 (ST_Distance on geography). They
 * differ by up to about 0.5 %: 99.7 m on the server can be 100.1 m here. Within this margin of 100 m
 * and 500 m the phone never holds a tap, so the server always decides at the limits.
 */
export const ARRIVAL_LIMIT_MARGIN_M = 5;

/**
 * Whether an ordinary «Llegué al destino» would only repeat a request the passenger has not answered
 * yet. It mirrors the one branch of update_ride_status_v2 that gates again (00537 B.3, 00783): no
 * rider consent to continue without GPS, a known position, and a distance above the radius the
 * server accepts (100 m) and up to the bypass maximum (500 m). Every other tap goes out and the
 * server decides: inside 100 m it is a normal arrival; beyond 500 m it answers too_far_for_bypass
 * and the far-pin confirmation opens; with the rider's consent (driver_gps_status) it skips the
 * proximity gate; without a position it checks the trip trail or asks for GPS. Once the passenger
 * confirmed or refused, the state is no longer "waiting" and the tap goes out too.
 */
export function holdsDestinationArrival(
  trip: (TripFields & Partial<Pick<Ride, 'driver_gps_status'>>) | null | undefined,
  wait: ArrivalWait | null,
  position: { latitude: unknown; longitude: unknown } | null,
): boolean {
  if (trip?.driver_gps_status === 'rider_consented') return false;
  const state = destinationConfirmationState(trip, wait, null, null);
  // Only an identified request (00783 UUID) is held. A legacy wait without one goes out, so the
  // server can create or renew a request the passenger can answer.
  if (state.kind !== 'waiting' || state.target !== 'destination' || !state.requestId) return false;
  const here = position ? usablePosition(position.latitude, position.longitude) : null;
  const dropoff = trip?.dropoff_location ? usablePosition(trip.dropoff_location.latitude, trip.dropoff_location.longitude) : null;
  if (!here || !dropoff) return false;
  const distance = haversineDistance(here, dropoff);
  return distance > FINISH_RIDE_RADIUS_M + ARRIVAL_LIMIT_MARGIN_M && distance < ARRIVAL_BYPASS_MAX_M - ARRIVAL_LIMIT_MARGIN_M;
}
