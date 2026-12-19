// TG-160: one decision for the driver sheet while an arrival waits for the passenger (00783).
//
// The trip row, read through the version gate, is the source of truth for the request UUID, its leg
// and the answer. The gated answer of «Llegué» is kept only to show the wait at once, before the
// next poll brings the row. The manual destination action is shown only when the server's
// eligibility says manual_enabled and eligible for this very request: never from a client flag,
// never because the RPC exists, never from the phone's clock alone.
import type { Ride } from '@tricigo/types';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { ARRIVAL_REQUEST_STATUS, isArrivalTarget, hasArrivalRequestColumns, type ArrivalTarget } from '@tricigo/utils';

/** What «Llegué» answered when the server gated it (pending_rider_confirmation). */
export interface ArrivalWait {
  rideId: string;
  target: ArrivalTarget | null;
  requestId: string | null;
  answer: 'pending' | 'rejected' | null;
  rejectionId: string | null;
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

type TripFields = Pick<Ride, 'id' | 'status'> & Partial<Pick<Ride,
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
    target = wait.target ?? (trip.status === 'in_progress' ? 'destination' : 'pickup');
    requestId = wait.requestId;
    rejected = wait.answer === 'rejected';
  } else {
    return { kind: 'none' };
  }
  if (trip.status !== ARRIVAL_REQUEST_STATUS[target]) return { kind: 'none' };

  // A refusal the server answered for this request counts even before the trip poll brings the row.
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
