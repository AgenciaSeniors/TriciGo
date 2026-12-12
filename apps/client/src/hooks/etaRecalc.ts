/**
 * Whether useETA should fetch a new route.
 *
 * A route to the same destination is throttled (one per `throttleMs`) and
 * skipped while the driver moved less than `minMoveM`. A NEW destination
 * (pickup → dropoff when the trip starts) always recalculates: otherwise a
 * driver who starts the trip without moving kept the pickup ETA, and a 4.7 km
 * trip read "~1 min" (QA R6-04). So does a stop added or marked on the way to it.
 */
export function etaNeedsRecalc(input: {
  now: number;
  lastCalcAt: number;
  throttleMs: number;
  /** Meters moved since the last calculation, null when there was none. */
  movedM: number | null;
  minMoveM: number;
  /** The stops still pending and the destination. */
  targetKey: string;
  lastTargetKey: string | null;
}): boolean {
  if (input.targetKey !== input.lastTargetKey) return true;
  if (input.now - input.lastCalcAt < input.throttleMs) return false;
  if (input.movedM !== null && input.movedM < input.minMoveM && input.lastCalcAt > 0) return false;
  return true;
}
