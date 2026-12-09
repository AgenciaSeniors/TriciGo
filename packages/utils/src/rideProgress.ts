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

/**
 * How far the measured distance left may fall short of the straight line
 * through what is still ahead before the route is taken to skip a stop: the
 * routing service snaps the driver, each stop and the dropoff to the nearest
 * road, which can shorten the route by a few tens of meters per point.
 */
const ROUTE_SNAP_SLACK_M = 150;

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
  /**
   * The stops the driver has not left yet, in visit order. The guess on the
   * straight line goes through them, and a route that skips one is not
   * trusted (TG-71 review: it was fetched before the stops loaded).
   */
  pendingStops?: ReadonlyArray<GeoPoint> | null;
}

/** Where the distance left was measured. */
export type TripProgressSource = 'route' | 'straight_line';

export interface TripProgressEstimate {
  /** Meters still to drive. */
  remainingM: number;
  /** Share of the planned trip already behind, 0 to 1, or null when its length is unknown. */
  fraction: number | null;
  /**
   * 'route' when measured on a route that goes through every stop still
   * pending; 'straight_line' when it is a guess: the straight line through
   * the stops to the dropoff, times the road factor. A guess can be far off
   * (a stop it does not know of, a winding road), so a screen should not
   * hold on to it once a route answers.
   */
  measuredOn: TripProgressSource;
  /**
   * Share of the drawn route (routeAhead, else plannedRoute) already behind
   * the driver, 0 to 1, or null without one. This, not `fraction`, is what a
   * map may paint as travelled: the live route starts where the driver was
   * when it was fetched, so the trip's share of it is mostly still ahead.
   */
  routeFraction: number | null;
}

/**
 * How much of the trip is left, from the driver's position.
 *
 * The distance left is measured on the route ahead of the driver when there is
 * one (its length minus what the driver covered since it was fetched), else on
 * the planned route, else guessed on the straight line through the pending
 * stops to the dropoff. A route that falls clearly short of that straight line
 * skips a stop, so the guess is used instead. The progress is the planned
 * length minus the distance left, so a detour never shows more than 100 % done.
 *
 * Projecting the driver onto the route ahead and dividing by the planned length
 * (what the screen did before) always gave about 0 %: that route starts at the
 * driver, so the driver is always near its start.
 */
export function estimateTripProgress(input: TripProgressInput): TripProgressEstimate | null {
  const { driver, routeAhead, plannedRoute, plannedDistanceM, dropoff } = input;
  if (!driver) return null;
  const stops = input.pendingStops ?? [];

  const route = routeAhead && routeAhead.length >= 2
    ? routeAhead
    : plannedRoute && plannedRoute.length >= 2
      ? plannedRoute
      : null;

  // The straight line from the driver through the pending stops to the dropoff.
  const straightM = dropoff ? polylineLengthM([driver, ...stops, dropoff]) : null;

  let remainingM: number | null = null;
  let measuredOn: TripProgressSource = 'route';
  let routeFraction: number | null = null;
  if (route) {
    const lengthM = polylineLengthM(route);
    const { distanceAlongRouteM } = projectPointOnPolyline(driver, route as GeoPoint[]);
    const alongM = Math.min(lengthM, Math.max(0, distanceAlongRouteM));
    routeFraction = lengthM > 0 ? alongM / lengthM : null;
    const onRouteM = Math.max(0, lengthM - alongM);
    // No road is shorter than the straight line through the same points: a
    // route that is, by more than snapping explains, goes around a stop.
    const skipsAStop = stops.length > 0
      && straightM != null
      && onRouteM + ROUTE_SNAP_SLACK_M * (stops.length + 1) < straightM;
    if (!skipsAStop) remainingM = onRouteM;
  }
  if (remainingM == null) {
    if (straightM == null) return null;
    remainingM = estimateRoadDistance(straightM);
    measuredOn = 'straight_line';
  }

  const total = plannedDistanceM != null && Number.isFinite(plannedDistanceM) && plannedDistanceM > 0
    ? plannedDistanceM
    : polylineLengthM(plannedRoute);
  const fraction = total > 0 ? Math.min(1, Math.max(0, 1 - remainingM / total)) : null;
  return { remainingM, fraction, measuredOn, routeFraction };
}
