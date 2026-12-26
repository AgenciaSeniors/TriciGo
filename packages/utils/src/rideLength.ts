import { haversineDistance, type GeoPoint } from './geo';
import { RIDE_CONFIG } from './ride-config';

/**
 * The straight line of a ride in metres: pickup, each stop in order, destination.
 * It is what RIDE_CONFIG.MAX_DISTANCE_M limits (TG-357; with the stops since TG-397).
 */
export function rideStraightLineM(points: readonly GeoPoint[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineDistance(points[i - 1]!, points[i]!);
  return total;
}

/** What makes a ride too long: its pickup and destination alone, or only its stops. */
export type RideTooFarCause = 'ends' | 'stops';

/**
 * Why a ride is over the longest one TriciGo does, or null when it is not. `points` go from the
 * pickup to the destination, with the stops in between. Before TG-397 only the two ends counted,
 * and a ride with far stops could pass the 200 km a trip may report when it ends.
 */
export function rideTooFarCause(points: readonly GeoPoint[]): RideTooFarCause | null {
  if (points.length < 2) return null;
  if (haversineDistance(points[0]!, points[points.length - 1]!) > RIDE_CONFIG.MAX_DISTANCE_M) return 'ends';
  return rideStraightLineM(points) > RIDE_CONFIG.MAX_DISTANCE_M ? 'stops' : null;
}
