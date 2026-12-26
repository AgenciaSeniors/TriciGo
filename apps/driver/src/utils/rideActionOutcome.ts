import type { Ride, RideStatus } from '@tricigo/types';
import { FINISH_RIDE_RADIUS_M, haversineDistance, isNetworkError, shouldOfferFinishRide } from '@tricigo/utils';
import { isStatusAhead } from './tripStatusOrder';

/**
 * TG-96 / TG-76: what the driver's trip buttons do when the answer does not come.
 *
 * The screen never moves ahead of the server. When a step fails, or has no answer in time, the
 * app reads the ride back before saying anything: the request may have landed and only its answer
 * got lost (seen on 2026-12-06: "Llegué" spun for a minute with the arrival already saved, and
 * "Terminar" said "Sin conexión" with the trip already charged).
 */

/** How long a step ("Voy en camino", "Llegué", "Iniciar viaje", "Llegué al destino") may wait. */
export const STEP_TIMEOUT_MS = 20_000;
/** The automatic resend of a dropped step: a shorter wait, so it holds the button less. */
export const STEP_RESEND_TIMEOUT_MS = 10_000;
/** The automatic resend runs at most this often, or when the phone reports the line is back. */
export const STEP_RESEND_EVERY_MS = 30_000;
/**
 * How long the button waits for a step to be saved on the phone (pendingTripStep). Past it, or if the
 * write fails, nothing is sent: the driver is told and chooses, and the app keeps trying to save it.
 */
export const STEP_STORE_TIMEOUT_MS = 2_000;
/** How long the read-back after a failed step or finish may take. */
export const REREAD_TIMEOUT_MS = 8_000;
/** The read-back after a failed accept: shorter, the offer window is running. */
export const ACCEPT_REREAD_TIMEOUT_MS = 5_000;

/** Code of the error withActionTimeout rejects with. */
export const STEP_TIMEOUT_CODE = 'STEP_TIMEOUT';

/** Reject with `{ code }` after `ms`. The request itself keeps going: its answer is ignored. */
export function withActionTimeout<T>(promise: Promise<T>, ms: number, code: string = STEP_TIMEOUT_CODE): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(Object.assign(new Error(`request timed out after ${ms} ms`), { code }));
    }, ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

function asRecord(err: unknown): Record<string, unknown> {
  return err !== null && typeof err === 'object' ? err as Record<string, unknown> : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * One line for the log, whatever was thrown. supabase-js returns PostgREST and network failures
 * as plain objects (`{ message, code, details, hint }`), so `String(err)` printed
 * "[object Object]" and hid the reason (TG-96 point 1).
 */
export function describeError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (err === null || err === undefined) return String(err);
  const record = asRecord(err);
  const parts: string[] = [];
  const name = err instanceof Error && err.name !== 'Error' ? err.name : null;
  const message = text(record.message);
  if (message) parts.push(name && !message.startsWith(name) ? `${name}: ${message}` : message);
  else if (name) parts.push(name);
  const code = text(record.code);
  if (code) parts.push(`code=${code}`);
  // `details` of a network failure is the stack trace: one line of it is enough.
  const details = text(record.details)?.split('\n')[0];
  if (details && details !== message) parts.push(`details=${details}`);
  const hint = text(record.hint);
  if (hint) parts.push(`hint=${hint}`);
  if (parts.length > 0) return parts.join(' | ');
  try {
    return JSON.stringify(err);
  } catch {
    return Object.prototype.toString.call(err);
  }
}

/**
 * The refusal code of an accept: accept_ride_v2's `error` (driver.service throws it as the
 * Error's message) or a PostgREST code. An empty code is not a code: a network failure comes back
 * as `{ message: 'TypeError: Network request failed', code: '' }`.
 */
export function acceptErrorCode(err: unknown): string | null {
  if (err instanceof Error) return text(err.message);
  const record = asRecord(err);
  // Raised by a trigger of the ride, which has no `error` to answer with (00861).
  if (record.details === 'vehicle_cannot_carry') return record.details;
  return text(record.code) ?? text(record.message);
}

/**
 * No answer from the ride's functions: the line dropped, one of our time limits ran out (the server
 * may have done it), or the API was up without its database (PGRST000 to PGRST003; driver.service
 * says SERVER_UNAVAILABLE). None of them is a refusal of the action.
 */
export function isConnectionFailure(err: unknown): boolean {
  const code = asRecord(err).code;
  return code === STEP_TIMEOUT_CODE || code === 'FINISH_TIMEOUT' || code === 'SERVER_UNAVAILABLE'
    || (typeof code === 'string' && /^PGRST00[0-3]$/.test(code)) || isNetworkError(err);
}

/** The server already has this step, or a later one: the driver's tap landed. */
export function stepLanded(serverStatus: string | null | undefined, nextStatus: RideStatus): boolean {
  return serverStatus === nextStatus || isStatusAhead(serverStatus, nextStatus);
}

const TERMINAL_STATUSES = new Set(['completed', 'canceled', 'disputed']);

/** The trip is over: completed, canceled or in dispute. */
export function isFinishedTripStatus(status: string | null | undefined): boolean {
  return TERMINAL_STATUSES.has(status ?? '');
}

/**
 * The driver is at the dropoff, away from the pickup, with the trip still at an earlier step: he made
 * the trip. "Iniciar viaje" sent from there would set pickup_at at that moment and bill the trip as
 * waiting (00660). The app offers "Ya terminé el viaje" (00697), which takes the start of the trip
 * from the GPS trail.
 */
export function madeTheTrip(
  trip: Pick<Ride, 'status' | 'ride_mode' | 'pickup_location' | 'dropoff_location'>,
  position: { latitude: number | null; longitude: number | null },
): boolean {
  const { latitude, longitude } = position;
  if (latitude === null || longitude === null || !trip.pickup_location) return false;
  const driver = { latitude, longitude };
  return shouldOfferFinishRide({
    status: trip.status, rideMode: trip.ride_mode, driver, dropoff: trip.dropoff_location ?? null,
  }) && haversineDistance(driver, trip.pickup_location) > FINISH_RIDE_RADIUS_M;
}
