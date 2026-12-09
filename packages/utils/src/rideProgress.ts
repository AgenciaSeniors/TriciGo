// ============================================================
// TriciGo — what the rider's active-ride screen says about time and distance
// (TG-71).
//
// One arrival figure per ride status, all from the same leg as the title:
//   - accepted / driver_en_route: minutes until the driver reaches the pickup.
//   - in_progress: minutes until the dropoff, and how much of the trip is left.
//   - arrived_at_pickup / arrived_at_destination: no minutes at all. The title
//     already says the driver arrived; a "~12 min" next to it (the trip's own
//     duration, measured toward the dropoff) contradicted it.
//
// Pure functions: the screen feeds them the sources it has (the Mapbox route,
// the OSRM hook, the live route ahead of the driver) and shows what they return.
// ============================================================

import { estimateRoadDistance, haversineDistance, projectPointOnPolyline } from './geo';
import type { GeoPoint } from './geo';

/** The leg an arrival figure measures: to the pickup, or to the dropoff. */
export type RideEtaPhase = 'pickup' | 'dropoff';

/**
 * The leg whose minutes the screen may show for a ride status, or null when it
 * shows none (the driver already arrived, or the ride is not under way).
 */
export function rideEtaPhase(status: string | null | undefined): RideEtaPhase | null {
  if (status === 'accepted' || status === 'driver_en_route') return 'pickup';
  if (status === 'in_progress') return 'dropoff';
  return null;
}

/** Minutes from one source, tagged with the leg they were measured for. */
export interface PhasedEta {
  phase: RideEtaPhase | null;
  minutes: number | null;
}

/**
 * The arrival figure for a ride status: the first source, in the order given,
 * that was measured for the status's leg. A source measured for another leg is
 * skipped: right after "Llegó" the Mapbox route still holds the minutes to the
 * pickup, and while the driver waits at the pickup it measures the whole trip.
 */
export function pickRideEtaMinutes(
  status: string | null | undefined,
  sources: ReadonlyArray<PhasedEta | null | undefined>,
): number | null {
  const phase = rideEtaPhase(status);
  if (!phase) return null;
  for (const source of sources) {
    if (!source || source.phase !== phase) continue;
    const { minutes } = source;
    if (typeof minutes === 'number' && Number.isFinite(minutes) && minutes >= 0) return minutes;
  }
  return null;
}

/** Length of a polyline in meters. */
export function polylineLengthM(points: ReadonlyArray<GeoPoint> | null | undefined): number {
  if (!points || points.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    total += haversineDistance(points[i]!, points[i + 1]!);
  }
  return total;
}

function remainingAlong(driver: GeoPoint, route: ReadonlyArray<GeoPoint>): number {
  const { distanceAlongRouteM } = projectPointOnPolyline(driver, route as GeoPoint[]);
  return Math.max(0, polylineLengthM(route) - distanceAlongRouteM);
}

export interface TripProgressInput {
  /** The driver's latest position. */
  driver: GeoPoint | null | undefined;
  /**
   * The live route from the driver to the dropoff (through the stops still
   * pending). It starts where the driver was when it was fetched, so the
   * driver's position is near its start, never near the pickup.
   */
  routeAhead?: ReadonlyArray<GeoPoint> | null;
  /** The planned route: pickup → stops → dropoff. */
  plannedRoute?: ReadonlyArray<GeoPoint> | null;
  /** The planned trip's length in meters (the denominator of the progress). */
  plannedDistanceM?: number | null;
  /** The dropoff, for when there is no route at all. */
  dropoff?: GeoPoint | null;
}

export interface TripProgressEstimate {
  /** Meters still to drive. */
  remainingM: number;
  /** Share of the planned trip already behind, 0 to 1, or null when its length is unknown. */
  fraction: number | null;
}

/**
 * How much of the trip is left, from the driver's position.
 *
 * The distance left is measured on the route ahead of the driver when there is
 * one (its length minus what the driver covered since it was fetched), else on
 * the planned route, else as the road distance to the dropoff. The progress is
 * the planned length minus that, so a detour never shows more than 100 % done.
 *
 * Projecting the driver onto the route ahead and dividing by the planned length
 * (what the screen did before) always gave about 0 %: that route starts at the
 * driver, so the driver is always near its start.
 */
export function estimateTripProgress(input: TripProgressInput): TripProgressEstimate | null {
  const { driver, routeAhead, plannedRoute, plannedDistanceM, dropoff } = input;
  if (!driver) return null;

  let remainingM: number;
  if (routeAhead && routeAhead.length >= 2) {
    remainingM = remainingAlong(driver, routeAhead);
  } else if (plannedRoute && plannedRoute.length >= 2) {
    remainingM = remainingAlong(driver, plannedRoute);
  } else if (dropoff) {
    remainingM = estimateRoadDistance(haversineDistance(driver, dropoff));
  } else {
    return null;
  }

  const total = plannedDistanceM != null && Number.isFinite(plannedDistanceM) && plannedDistanceM > 0
    ? plannedDistanceM
    : polylineLengthM(plannedRoute);
  const fraction = total > 0 ? Math.min(1, Math.max(0, 1 - remainingM / total)) : null;
  return { remainingM, fraction };
}
