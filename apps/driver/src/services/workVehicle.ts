// ============================================================
// The vehicle the driver works with, as the passenger hears it the moment he
// accepts (the accept broadcast).
//
// The server puts the vehicle on the ride (rides.vehicle_id, 00713), so only
// that one is announced: with another one at hand, or none, the broadcast goes
// without the vehicle and the passenger's app reads it from the ride.
//
// The one at hand is read once and kept. 00740 lets the driver change it
// (choose another, edit it, delete it), and an answer can come late, out of
// order or never. So while a change has no answer nothing is kept; after
// changes that overlapped it is read again; and after one the app gave up on,
// which may still be running on the server, no read is kept for a minute.
// ============================================================

import { AppError, driverService } from '@tricigo/api';
import type { Vehicle } from '@tricigo/types';

/** A request the app gave up on is over on the server by then (statements are cancelled at 8 s). */
const GIVEN_UP_MS = 60_000;

const known = new Map<string, Vehicle | null>();
/** Moves with every change: what started before it is older than it. */
let version = 0;
/** Changes without an answer yet. */
let running = 0;
/** Until then a change the app gave up on may still land. */
let unsureUntil = 0;

/** The vehicle at hand, or null while it is not known. */
export function getWorkVehicle(driverId: string): Vehicle | null {
  return known.get(driverId) ?? null;
}

/**
 * The vehicle to announce for a ride just accepted: the one the server put on it, if it is the one
 * at hand. `rideVehicleId` is undefined before 00713: then the one at hand is all there is.
 */
export function vehicleToAnnounce(driverId: string, rideVehicleId: string | null | undefined): Vehicle | null {
  const vehicle = getWorkVehicle(driverId);
  if (rideVehicleId === undefined || vehicle?.id === rideVehicleId) return vehicle;
  // Changed somewhere else (another phone, a reviewer): read it for the next ride.
  known.delete(driverId);
  void loadWorkVehicle(driverId);
  return null;
}

/** Reads it if it is not known. Never throws: without it the broadcast goes without the vehicle. */
export async function loadWorkVehicle(driverId: string): Promise<void> {
  if (known.get(driverId) || running > 0 || Date.now() < unsureUntil) return;
  const startedAt = version;
  try {
    const vehicle = await driverService.getVehicle(driverId);
    if (startedAt === version) known.set(driverId, vehicle);
  } catch {
    // Not critical: the next check reads it.
  }
}

/** The server said no (a reason of ours, a SQLSTATE, a PostgREST code): nothing is left running there. */
function serverAnswered(err: unknown): boolean {
  if (err instanceof AppError) return err.code !== 'SERVER_UNAVAILABLE';
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (/^PGRST(?!00)/.test(code) || /^(?=.*\d)[0-9A-Z]{5}$/.test(code));
}

/**
 * Runs a change of the vehicle he works with. `after` says which one it is from the answer, or null
 * when the answer does not say it or he has none now.
 */
export async function changeWorkVehicle<T>(
  driverId: string,
  change: () => Promise<T>,
  after: (answer: T) => Vehicle | null,
): Promise<T> {
  version += 1;
  running += 1;
  const mine = version;
  const startedAlone = running === 1 && Date.now() >= unsureUntil;
  known.delete(driverId);
  try {
    const answer = await change();
    const vehicle = after(answer);
    // With another change in between, the order of the answers is not the order of the server.
    if (vehicle && startedAlone && mine === version) known.set(driverId, vehicle);
    return answer;
  } catch (err) {
    if (!serverAnswered(err)) {
      unsureUntil = Date.now() + GIVEN_UP_MS;
      setTimeout(() => { void loadWorkVehicle(driverId); }, GIVEN_UP_MS);
    }
    throw err;
  } finally {
    running -= 1;
    void loadWorkVehicle(driverId);
  }
}
