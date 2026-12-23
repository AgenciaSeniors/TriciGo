/**
 * The leg of a ride the driver is on, and what is left of it (TG-78).
 *
 * The driver's trip screen used to measure the same thing four ways and show
 * them side by side: the turn-by-turn route's whole steps, a throttled OSRM
 * call that kept its last answer across statuses («Destino en ~0 min» 3.4 km
 * away), a straight line («Llegaste al destino» next to «492 m»), and the
 * far-pin sheet's distance frozen at the tap. Everything now reads one
 * LegProgress: measured along the navigation route while it runs toward the
 * leg's point, otherwise estimated from the same GPS fix.
 */
import {
  estimateRoadDistance,
  haversineDistance,
  projectPointOnPolylineWithin,
  usablePosition,
  type GeoPoint,
  type RouteWindow,
} from './geo';

/** The point a leg ends at: the passenger's pickup or the ride's destination. */
export type TripLeg = 'pickup' | 'dropoff';

/** Urban speed for a leg estimated without a route: 20 km/h, Havana traffic. */
export const LEG_ESTIMATE_SPEED_MPS = 20_000 / 3600;

/** Two points of the same ride row match within this; they are compared, never recomputed. */
export const SAME_POINT_TOLERANCE_M = 5;

export interface LegProgress {
  /** Road distance still to cover, meters. */
  distanceM: number;
  /** Driving time still ahead, seconds. */
  durationS: number;
  /** 'route': along the navigation route; 'estimate': straight lines times the urban road factor. */
  source: 'route' | 'estimate';
}

export interface RouteLegMeasure extends LegProgress {
  source: 'route';
  /** How far along the route the driver's projection is, meters. */
  alongM: number;
}

const HEADING_TO_PICKUP = new Set(['accepted', 'driver_en_route']);

/**
 * The point the distances are measured to: the pickup until the arrival is marked
 * there, the destination during the trip, none at a point or after.
 */
export function tripLegFor(status: string | null | undefined): TripLeg | null {
  if (status && HEADING_TO_PICKUP.has(status)) return 'pickup';
  if (status === 'in_progress') return 'dropoff';
  return null;
}

/**
 * Where the in-app navigation may go: the pickup while heading there, the destination
 * from the pickup on (at arrived_at_pickup only as a preview the driver starts with
 * «Guía»), nowhere once the destination is reached.
 */
export function navigationLegFor(status: string | null | undefined): TripLeg | null {
  if (status && HEADING_TO_PICKUP.has(status)) return 'pickup';
  if (status === 'arrived_at_pickup' || status === 'in_progress') return 'dropoff';
  return null;
}

/** A point to measure with (see usablePosition: never 0,0). */
function usable(p: GeoPoint | null | undefined): p is GeoPoint {
  return !!p && usablePosition(p.latitude, p.longitude) !== null;
}

/**
 * What is left of a route from the driver's projection onto it (arc length), and the
 * route's time scaled to that share. Live with every GPS fix, no request.
 *
 * A driver off the route (a reroute that failed, no network) still has to get back to
 * it: the straight line to the projected point is added, counted like the estimate
 * counts one. Without it, a driver 800 m beside a misplaced pin projects onto the
 * route's end and reads «0 m» (TG-78 money review).
 *
 * `window`: where on the route the navigation knows the driver can be (RouteWindow), so a
 * route that passes a place twice is measured on the pass the driver is on (TG-78
 * cross-review). By default, the whole route.
 *
 * `target`: the point the leg ends at. A route ends on the road, and the pin can be past it
 * (inside a block, a park, a hotel's grounds): that last stretch counts too, like the way back
 * to the route. So what is left is never less than the straight line to the pin, which is what
 * the server holds «Llegué» by (TG-403), and it does not jump when the navigation ends there.
 *
 * `straightToTarget`: a driver who leaves the road for the pin is already on that last stretch. What
 * is left shrinks with what he has already come nearer, and he is not sent back to the road and out
 * again, which grew as he got closer. It has no threshold, so it does not jump: on the road it is
 * the road's measure, past its end the estimate to the pin, and moving away from the pin counts in
 * full, as beside the road. Where the road still goes round (a U-turn, a one-way pair) being nearer to
 * the pin is only the GPS, and it counts as beside the road. False while a stop is still to be made.
 */
export function measureLegAlongRoute(
  driver: GeoPoint | null | undefined,
  coordinates: ReadonlyArray<readonly [number, number]>,
  routeDurationS: number,
  window: RouteWindow = {},
  target: GeoPoint | null = null,
  straightToTarget = true,
): RouteLegMeasure | null {
  if (!usable(driver) || coordinates.length < 2) return null;
  const line: GeoPoint[] = coordinates.map(([latitude, longitude]) => ({ latitude, longitude }));
  if (!line.every(usable)) return null;
  let totalM = 0;
  for (let i = 0; i < line.length - 1; i++) totalM += haversineDistance(line[i]!, line[i + 1]!);
  if (!(totalM > 0)) return null;
  const projection = projectPointOnPolylineWithin(driver, line, window);
  const alongM = Math.min(totalM, projection.distanceAlongRouteM);
  const leftOnRouteM = Math.max(0, totalM - alongM);
  const offRoadM = haversineDistance(driver, projection.projectedPoint);
  const endToTargetM = usable(target) ? haversineDistance(line[line.length - 1]!, target) : 0;
  const pastRouteM = estimateRoadDistance(endToTargetM);
  // Of what is left from the point of the road beside him: the part still to do, and how much of the way
  // off the road was not towards the pin (1: all of it, he has to come back; 0: he goes straight to it).
  let stillToDo = 1;
  let astray = 1;
  if (straightToTarget && usable(target) && offRoadM > 0) {
    const fromRoadM = haversineDistance(projection.projectedPoint, target);
    const toTargetM = haversineDistance(driver, target);
    if (toTargetM < fromRoadM) {
      // Outside the window but on another pass of the route (a GPS jump undone), he has not left the road.
      const offAnyPassM = haversineDistance(driver, projectPointOnPolylineWithin(driver, line).projectedPoint);
      // Up to 3 times the straight line it is the way in; from 5, the road goes round. In between, in part.
      const timesStraight = (leftOnRouteM + pastRouteM) / fromRoadM;
      const left = Math.min(1, offAnyPassM / offRoadM) * Math.min(1, Math.max(0, (5 - timesStraight) / 2));
      stillToDo = 1 - left * (1 - toTargetM / fromRoadM);
      astray = 1 - left * Math.min(1, (fromRoadM - toTargetM) / offRoadM);
    }
  }
  const backToRouteM = estimateRoadDistance(offRoadM * astray);
  const remainingM = (leftOnRouteM + pastRouteM) * stillToDo + backToRouteM;
  const onRouteS = routeDurationS > 0 ? routeDurationS * (leftOnRouteM / totalM) : leftOnRouteM / LEG_ESTIMATE_SPEED_MPS;
  const durationS = (onRouteS + pastRouteM / LEG_ESTIMATE_SPEED_MPS) * stillToDo + backToRouteM / LEG_ESTIMATE_SPEED_MPS;
  return { distanceM: Math.round(remainingM), durationS: Math.round(durationS), source: 'route', alongM };
}

/**
 * Without a route: straight lines from the driver through the pending stops to the
 * target, times the urban road factor, at the urban speed. Stops without coordinates
 * are skipped rather than measured to 0,0.
 */
export function estimateLeg(
  driver: GeoPoint | null | undefined,
  target: GeoPoint | null | undefined,
  stops: readonly GeoPoint[] = [],
): LegProgress | null {
  if (!usable(driver) || !usable(target)) return null;
  const points: GeoPoint[] = [driver, ...stops.filter(usable), target];
  let straightM = 0;
  for (let i = 0; i < points.length - 1; i++) straightM += haversineDistance(points[i]!, points[i + 1]!);
  const roadM = estimateRoadDistance(straightM);
  return { distanceM: Math.round(roadM), durationS: Math.round(roadM / LEG_ESTIMATE_SPEED_MPS), source: 'estimate' };
}

/** Whole minutes to show for the time still ahead: at least 1, never «0 min» with road left. */
export function legMinutes(durationS: number): number {
  if (!Number.isFinite(durationS) || durationS <= 0) return 1;
  return Math.max(1, Math.round(durationS / 60));
}

/** The same point of the ride (the navigation's point against the leg's), within a few meters. */
export function isSamePoint(
  a: GeoPoint | null | undefined,
  b: GeoPoint | null | undefined,
  toleranceM: number = SAME_POINT_TOLERANCE_M,
): boolean {
  if (!usable(a) || !usable(b)) return false;
  return haversineDistance(a, b) <= toleranceM;
}
