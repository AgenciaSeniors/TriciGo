// ============================================================
// The vehicle the driver works with, as the passenger hears it the moment he
// accepts (the accept broadcast). The ride itself keeps its vehicle on the
// server (rides.vehicle_id, 00713); this one only has to agree with it.
//
// It is read once and kept. 00740 lets the driver change it (choose another,
// edit it, delete it), and an answer can come late, out of order or never. So
// while a change has no answer nothing is kept, and after one that failed or
// overlapped another it is read again: the server knows what it ended up with.
// ============================================================

import { driverService } from '@tricigo/api';
import type { Vehicle } from '@tricigo/types';

const known = new Map<string, Vehicle | null>();
/** Moves with every change: what started before it is older than it. */
let version = 0;
/** Changes without an answer yet. */
let running = 0;

/** The vehicle to announce, or null while it is not known. */
export function getWorkVehicle(driverId: string): Vehicle | null {
  return known.get(driverId) ?? null;
}

/** Reads it if it is not known. Never throws: without it the broadcast goes without the vehicle. */
export async function loadWorkVehicle(driverId: string): Promise<void> {
  if (known.get(driverId) || running > 0) return;
  const startedAt = version;
  try {
    const vehicle = await driverService.getVehicle(driverId);
    if (startedAt === version) known.set(driverId, vehicle);
  } catch {
    // Not critical: the next check reads it.
  }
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
  const startedAlone = running === 1;
  known.delete(driverId);
  try {
    const answer = await change();
    const vehicle = after(answer);
    // With another change in between, the order of the answers is not the order of the server.
    if (vehicle && startedAlone && mine === version) known.set(driverId, vehicle);
    return answer;
  } finally {
    running -= 1;
    void loadWorkVehicle(driverId);
  }
}
