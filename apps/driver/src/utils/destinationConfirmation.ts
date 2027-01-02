// TG-160: one decision for the driver sheet while an arrival waits for the passenger (00783).
//
// The trip row, read through the version gate, is the source of truth for the request UUID, its leg
// and the answer. The gated answer of «Llegué» is kept only to show the wait at once, before the
// next poll brings the row. The manual destination action is shown only when the server's
// eligibility says manual_enabled and eligible for this very request: never from a client flag,
// never because the RPC exists, never from the phone's clock alone.
//
// TG-403: the passenger's yes is part of the same decision, and it belongs to one request. The sheet
// and the notice read it from here, so an old yes is not told twice, on another leg or on another ride.
// It needs the request the row names, so it is all behind 00783: without its columns the wait is the one
// of before, which only stands while the passenger app of today has the question on screen.
import type { Ride } from '@tricigo/types';
import type { DestinationArrivalEligibility } from '@tricigo/api';
import { serverNowMs } from '@tricigo/api/serverClock';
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

/** How long the server takes a yes for (update_ride_status_v2), from the answer. */
export const ARRIVAL_YES_VALID_MS = 5 * 60_000;

/**
 * The request the row names (00783) for the leg the driver is on, and the passenger's yes to it. Null on
 * the server of today: its row has two times that nothing clears and does not say what they are about, so
 * a yes cannot be tied to a request there, and that server works as before TG-403.
 */
function requestOnRow(trip: TripFields): { requestId: string; target: ArrivalTarget; yesAtMs: number | null; rejected: boolean } | null {
  const { gps_override_request_id: requestId, gps_override_target: target } = trip;
  if (!requestId || !isArrivalTarget(target) || trip.status !== ARRIVAL_REQUEST_STATUS[target]) return null;
  const yesAtMs = Date.parse(trip.gps_override_confirmed_at ?? '');
  return { requestId, target, yesAtMs: Number.isFinite(yesAtMs) ? yesAtMs : null, rejected: !!trip.gps_override_rejection_id };
}

/**
 * The passenger's yes to «Llegué» on the leg the driver is on, while the server still takes it. The
 * key is one per request: what the driver has already been told. Always null without 00783.
 */
export function arrivalYes(
  trip: TripFields | null | undefined,
  nowMs: number = serverNowMs(),
): { key: string; target: ArrivalTarget } | null {
  const request = trip ? requestOnRow(trip) : null;
  if (!trip || !request || request.yesAtMs === null || nowMs >= request.yesAtMs + ARRIVAL_YES_VALID_MS) return null;
  return { key: `${trip.id}:${request.requestId}`, target: request.target };
}

export type DestinationConfirmationState =
  | { kind: 'none' }
  | {
    /** The passenger said yes to this request: the ordinary «Llegué» goes through (TG-403, with 00783). */
    kind: 'confirmed';
    target: ArrivalTarget;
    requestId: string;
    /** Server time from which the server asks the passenger again. */
    validUntilMs: number;
  }
  | {
    kind: 'waiting' | 'rejected';
    target: ArrivalTarget;
    requestId: string | null;
    /** «Podrás confirmar la llegada en N s»: only when the server switch is on. */
    guidanceSeconds: number | null;
    /** «El pasajero ya llegó»: only when the server says eligible for this request. */
    manualAvailable: boolean;
  };

/**
 * What the driver is told of each state: the same words on the sheet and in the notice (TG-403). On a
 * ride for someone else only who booked can answer in the app, so the words name that person. While it
 * waits, the sheet adds the distance to the title and its reason to the detail.
 */
export function arrivalWords(
  kind: 'waiting' | 'rejected' | 'confirmed',
  target: ArrivalTarget,
  forSomeoneElse: boolean,
): { titleKey: string; detailKey: string } {
  if (kind === 'waiting') {
    return forSomeoneElse
      ? { titleKey: 'driver:trip.arrival_waiting_no_distance', detailKey: 'driver:guest_ride.arrival_asked' }
      : { titleKey: 'driver:trip.arrival_waiting_no_distance', detailKey: 'driver:trip.arrival_asked' };
  }
  if (kind === 'rejected') {
    if (forSomeoneElse) return { titleKey: 'driver:guest_ride.arrival_rejected', detailKey: 'driver:guest_ride.arrival_rejected_help' };
    return {
      // The destination question is answered «Todavía no»; the pickup one, «No te veo».
      titleKey: target === 'destination' ? 'driver:trip.arrival_rejected_destination' : 'driver:trip.arrival_rejected',
      detailKey: 'driver:trip.arrival_rejected_help',
    };
  }
  return {
    titleKey: forSomeoneElse ? 'driver:guest_ride.arrival_confirmed' : 'driver:trip.rider_confirmed_arrival_title',
    detailKey: target === 'pickup' ? 'driver:trip.rider_confirmed_arrival_sub_pickup' : 'driver:trip.rider_confirmed_arrival_sub_destination',
  };
}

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
  /** Server time: how long a yes is still good for. */
  nowMs: number = serverNowMs(),
): DestinationConfirmationState {
  if (!trip) return { kind: 'none' };
  let target: ArrivalTarget | null = null;
  let requestId: string | null = null;
  let rejected = false;
  // A row read before the gated answer speaks of an earlier request: a yes that ran out, a no.
  const rowIsOlder = wait?.rideId === trip.id && typeof wait.rideVersion === 'number'
    && typeof trip.version === 'number' && trip.version < wait.rideVersion;
  const request = rowIsOlder ? null : requestOnRow(trip);
  if (request?.yesAtMs != null) {
    // Also over a no it reverses. Once it runs out, the next «Llegué» asks again: nobody is waited for.
    const validUntilMs = request.yesAtMs + ARRIVAL_YES_VALID_MS;
    return nowMs < validUntilMs
      ? { kind: 'confirmed', target: request.target, requestId: request.requestId, validUntilMs }
      : { kind: 'none' };
  }
  if (request) {
    target = request.target;
    requestId = request.requestId;
    rejected = request.rejected;
  } else if (wait && wait.rideId === trip.id) {
    // The row has not caught up yet, or the server lacks 00783: the gated answer speaks.
    // Without 00783, a yes on the row, of any time, takes the question off the passenger's phone: nobody is
    // waited for. The driver's next «Llegué» goes out, as always.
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

/** Whether the driver is farther than the server with 00783 takes a yes at: neither the sheet nor the notice promise it. */
export function arrivalYesTooFar(
  trip: Partial<Pick<Ride, 'pickup_location' | 'dropoff_location'>>,
  target: ArrivalTarget,
  position: { latitude: unknown; longitude: unknown } | null,
): boolean {
  const point = target === 'pickup' ? trip.pickup_location : trip.dropoff_location;
  const here = position ? usablePosition(position.latitude, position.longitude) : null;
  const there = usablePosition(point?.latitude, point?.longitude);
  return !!here && !!there && haversineDistance(here, there) > ARRIVAL_BYPASS_MAX_M;
}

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
