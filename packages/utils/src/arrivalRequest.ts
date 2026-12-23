// TG-160: the driver's request to confirm an arrival the GPS places 100 to 500 m away,
// and what the booking customer sees. 00783 gives each request an opaque UUID, a leg
// (pickup or destination) and a saved refusal with its own UUID. The apps never derive
// identity from a timestamp: they pass both UUIDs back unchanged.

export type ArrivalTarget = 'pickup' | 'destination';

export interface ArrivalRequestRide {
  status: string;
  driver_gps_status?: string | null;
  /** When the ride started: before 00783, what tells a request of the destination from one of the pickup. */
  pickup_at?: string | null;
  gps_override_requested_at?: string | null;
  gps_override_confirmed_at?: string | null;
  /** Undefined (the key is missing) while 00783 is not applied; null when there is no request. */
  gps_override_request_id?: string | null;
  gps_override_target?: string | null;
  gps_override_rejection_id?: string | null;
  gps_override_rejected_at?: string | null;
}

export type RiderArrivalPrompt =
  | { kind: 'none' }
  /** Server without 00783: the old ride-only "Sí" still works; "No" cannot be saved. */
  | { kind: 'legacy' }
  | { kind: 'pending'; requestId: string; target: ArrivalTarget }
  | { kind: 'rejected'; requestId: string; target: ArrivalTarget; rejectionId: string };

/** The status the ride holds while the driver's request for this leg can be answered. */
export const ARRIVAL_REQUEST_STATUS: Record<ArrivalTarget, string> = {
  pickup: 'driver_en_route',
  destination: 'in_progress',
};

export function isArrivalTarget(value: unknown): value is ArrivalTarget {
  return value === 'pickup' || value === 'destination';
}

/** True when the server returns the request columns of 00783 (each key is present, maybe null). */
export function hasArrivalRequestColumns(ride: ArrivalRequestRide): boolean {
  return ride.gps_override_request_id !== undefined;
}

/**
 * Before 00783 nothing clears a yes: the one given at the pickup stays on the row for the whole ride.
 * It answers the request on the row unless it is older than it (TG-403).
 */
function legacyRequestAnswered(ride: ArrivalRequestRide): boolean {
  if (!ride.gps_override_confirmed_at) return false;
  return !(Date.parse(ride.gps_override_confirmed_at) < Date.parse(ride.gps_override_requested_at ?? ''));
}

/**
 * Before 00783 nothing clears a request either: one of the pickup is a question only while the driver is on
 * his way there. Answered during the ride, its yes would let him mark the destination from anywhere (TG-403).
 */
function legacyRequestIsOpen(ride: ArrivalRequestRide): boolean {
  if (!ride.gps_override_requested_at || legacyRequestAnswered(ride)) return false;
  if (ride.status === ARRIVAL_REQUEST_STATUS.pickup) return true;
  return ride.status === ARRIVAL_REQUEST_STATUS.destination
    && !(Date.parse(ride.gps_override_requested_at) < Date.parse(ride.pickup_at ?? ''));
}

/**
 * What the booking customer is asked. A confirmation from another leg or another request
 * never hides the current question: only the current request's own answer does.
 */
export function riderArrivalPrompt(ride: ArrivalRequestRide | null | undefined): RiderArrivalPrompt {
  if (!ride || ride.driver_gps_status === 'unavailable') return { kind: 'none' };
  if (!hasArrivalRequestColumns(ride)) {
    return legacyRequestIsOpen(ride) ? { kind: 'legacy' } : { kind: 'none' };
  }
  const requestId = ride.gps_override_request_id;
  const target = ride.gps_override_target;
  // A pre-00783 row without an identity cannot be answered: the server asks again first.
  if (!requestId || !isArrivalTarget(target) || !ride.gps_override_requested_at) return { kind: 'none' };
  if (ride.status !== ARRIVAL_REQUEST_STATUS[target]) return { kind: 'none' };
  if (ride.gps_override_confirmed_at) return { kind: 'none' };
  if (ride.gps_override_rejection_id) {
    return { kind: 'rejected', requestId, target, rejectionId: ride.gps_override_rejection_id };
  }
  return { kind: 'pending', requestId, target };
}

/** A stable key for the prompt, so a screen can drop a local busy/failed state when the question changes. */
export function riderArrivalPromptKey(prompt: RiderArrivalPrompt): string {
  if (prompt.kind === 'pending') return `pending:${prompt.requestId}`;
  if (prompt.kind === 'rejected') return `rejected:${prompt.requestId}:${prompt.rejectionId}`;
  return prompt.kind;
}

export interface ArrivalAnswerResult {
  requestId: string;
  target: ArrivalTarget | null;
  answer: 'confirmed' | 'rejected';
  rejectionId: string | null;
  confirmedAt: string | null;
  rejectedAt: string | null;
  rideVersion: number | null;
}

/**
 * The ride as the server left it after a saved answer, for the screen to show before the
 * next poll. Applies only to the same request; a newer ride version on screen wins.
 */
export function rideWithArrivalAnswer<T extends ArrivalRequestRide & { version?: number | null }>(
  ride: T,
  result: ArrivalAnswerResult,
): T {
  if (ride.gps_override_request_id !== result.requestId) return ride;
  if (result.rideVersion != null && ride.version != null && result.rideVersion < ride.version) return ride;
  return {
    ...ride,
    gps_override_confirmed_at: result.confirmedAt,
    gps_override_rejection_id: result.rejectionId,
    gps_override_rejected_at: result.rejectedAt,
    ...(result.rideVersion != null ? { version: result.rideVersion } : {}),
  };
}
