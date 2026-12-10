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

/** Minutes from one source, tagged with what they were measured for. */
export interface PhasedEta {
  phase: RideEtaPhase | null;
  minutes: number | null;
  /** The stops they were measured through, in visit order. Left out: none. */
  stops?: ReadonlyArray<GeoPoint>;
}

/**
 * The arrival figure for a ride status: the first source, in the order given,
 * that was measured for the status's leg. A source measured for another leg is
 * skipped: right after "Llegó" the Mapbox route still holds the minutes to the
 * pickup, and while the driver waits at the pickup it measures the whole trip.
 *
 * Minutes to the dropoff also have to go through the stops still pending, and no
 * other: after the rider added one, the bar and the distance left counted it and
 * the minutes did not. Unlike a route, a figure cannot be cut at a stop already
 * left, so it goes too. The stops come after the pickup: the wait for the driver
 * has none.
 */
export function pickRideEtaMinutes(
  status: string | null | undefined,
  sources: ReadonlyArray<PhasedEta | null | undefined>,
  pendingStops: ReadonlyArray<GeoPoint> = [],
): number | null {
  const phase = rideEtaPhase(status);
  if (!phase) return null;
  for (const source of sources) {
    if (!source || source.phase !== phase) continue;
    if (phase === 'dropoff' && !sameStops(source.stops ?? [], pendingStops)) continue;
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
 * A route together with the stops it was asked to go through, in visit order.
 * The points alone do not say it: a winding route that skips a stop can be
 * longer than the right one (#1390 review: the bar was set on such a route).
 */
export interface TripRoute {
  coordinates: GeoPoint[];
  stops: GeoPoint[];
}

/** The same stop, to about a meter: its coordinates may come from two sources. */
function sameStop(a: GeoPoint, b: GeoPoint): boolean {
  return Math.abs(a.latitude - b.latitude) < 1e-5 && Math.abs(a.longitude - b.longitude) < 1e-5;
}

/** Whether two lists name the same stops in the same order. */
export function sameStops(a: ReadonlyArray<GeoPoint>, b: ReadonlyArray<GeoPoint>): boolean {
  return a.length === b.length && a.every((stop, i) => sameStop(stop, b[i]!));
}

/**
 * Whether a route asked to go through `routeStops` visits every stop still
 * pending, in order. Stops the driver already left may come before them: the
 * route was fetched when they were pending too.
 */
export function routeVisitsStops(
  routeStops: ReadonlyArray<GeoPoint>,
  pendingStops: ReadonlyArray<GeoPoint>,
): boolean {
  let next = 0;
  for (const stop of routeStops) {
    if (next < pendingStops.length && sameStop(stop, pendingStops[next]!)) next++;
  }
  return next === pendingStops.length;
}

/**
 * The route to draw and measure during the trip: the live one from the driver
 * while it visits the stops still pending, else the planned one if it was
 * planned through the trip's stops, else whatever there is. After a stop is
 * added, the live route still skips it until the new one answers.
 */
export function pickTripRoute(
  live: TripRoute | null | undefined,
  planned: TripRoute | null | undefined,
  tripStops: ReadonlyArray<GeoPoint>,
  pendingStops: ReadonlyArray<GeoPoint>,
): TripRoute | null {
  if (live && routeVisitsStops(live.stops, pendingStops)) return live;
  if (planned && sameStops(planned.stops, tripStops)) return planned;
  return live ?? planned ?? null;
}

/**
 * Meters along the route at which it reaches each stop, in visit order. A
 * route often passes a stop's street twice (out and back), so the stops are
 * placed together: the places, in order, that are nearest to them overall.
 */
function placeStopsOnRoute(route: ReadonlyArray<GeoPoint>, stops: ReadonlyArray<GeoPoint>): number[] {
  const segments = route.length - 1;
  const startM: number[] = [0];
  for (let i = 0; i < segments; i++) startM.push(startM[i]! + haversineDistance(route[i]!, route[i + 1]!));

  // cost[i]: the least total distance with the stops so far placed in order up
  // to segment i. at[j][i]: the segment that holds stop j in that case.
  let cost: number[] = new Array(segments).fill(0);
  const at: number[][] = [];
  const alongM: number[][] = [];
  for (const stop of stops) {
    const nextCost: number[] = [];
    const seg: number[] = [];
    const along: number[] = [];
    for (let i = 0; i < segments; i++) {
      const hit = projectPointOnPolyline(stop, [route[i]!, route[i + 1]!]);
      along.push(startM[i]! + hit.distanceAlongRouteM);
      const here = cost[i]! + haversineDistance(stop, hit.projectedPoint);
      const before = i > 0 ? nextCost[i - 1]! : Infinity;
      // Out and back on one line, both passes are as near: the first one counts.
      const later = here < before - 1;
      nextCost.push(later ? here : before);
      seg.push(later ? i : seg[i - 1]!);
    }
    cost = nextCost;
    at.push(seg);
    alongM.push(along);
  }

  const places: number[] = new Array(stops.length);
  let last = segments - 1;
  for (let j = stops.length - 1; j >= 0; j--) {
    last = at[j]![last]!;
    places[j] = alongM[j]![last]!;
  }
  // Two stops on one segment may come out swapped; they are visited in order.
  for (let j = 1; j < places.length; j++) places[j] = Math.max(places[j]!, places[j - 1]!);
  return places;
}

/** The part of a route between two distances along it. */
function sliceRoute(route: ReadonlyArray<GeoPoint>, fromM: number, toM: number): GeoPoint[] {
  const part: GeoPoint[] = [];
  let walked = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i]!;
    const b = route[i + 1]!;
    const length = haversineDistance(a, b);
    const at = (m: number): GeoPoint => {
      const t = length > 0 ? Math.min(1, Math.max(0, (m - walked) / length)) : 0;
      return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t };
    };
    if (walked + length >= fromM && walked <= toM) {
      if (part.length === 0) part.push(at(fromM));
      part.push(at(toM));
    }
    walked += length;
  }
  return part;
}

/**
 * How close counts as on the route: the two carriageways of an avenue plus GPS
 * error. A driver on another leg, and this much further from the one the stops
 * say, drove past a stop that nobody marked as left.
 */
const LEG_MATCH_M = 50;

/**
 * Meters of the route behind the driver. The stops say which leg that is: the
 * driver is past the stops already left and not past the ones still pending.
 * On a trip that goes out to a stop and back along the same street, the
 * nearest point alone can be on the way back while the driver goes out.
 */
function metersAlongRoute(
  driver: GeoPoint,
  route: ReadonlyArray<GeoPoint>,
  routeStops: ReadonlyArray<GeoPoint>,
  pendingStops: ReadonlyArray<GeoPoint>,
): number {
  const nearest = projectPointOnPolyline(driver, route as GeoPoint[]);
  if (routeStops.length === 0) return nearest.distanceAlongRouteM;

  // The stops still pending are the last ones of the route. Matched from the
  // end: a trip can stop twice at the same place.
  let firstPending = routeStops.length;
  for (let k = pendingStops.length - 1; k >= 0; k--) {
    do firstPending--;
    while (firstPending > 0 && !sameStop(routeStops[firstPending]!, pendingStops[k]!));
  }
  const places = placeStopsOnRoute(route, routeStops);
  const fromM = firstPending > 0 ? places[firstPending - 1]! : 0;
  const toM = firstPending < places.length ? places[firstPending]! : polylineLengthM(route);
  const leg = sliceRoute(route, fromM, toM);
  if (leg.length < 2) return nearest.distanceAlongRouteM;

  const onLeg = projectPointOnPolyline(driver, leg);
  const nearestM = haversineDistance(driver, nearest.projectedPoint);
  const legM = haversineDistance(driver, onLeg.projectedPoint);
  const onAnotherLeg = nearestM <= LEG_MATCH_M && legM - nearestM > LEG_MATCH_M;
  return onAnotherLeg ? nearest.distanceAlongRouteM : fromM + onLeg.distanceAlongRouteM;
}

/** The driver is at a stop: the radius in which the driver's app marks the arrival by itself. */
const STOP_REACHED_M = 50;
/** The driver went on from a stop: further than parking or turning around it takes. */
const STOP_LEFT_M = 150;

/**
 * Positions can come far apart, and none of them next to a stop the driver went
 * by. The straight line between two in a row then shows it, if it is short enough
 * to be what was driven: further or longer apart the driver may have taken any
 * street, and faster than this it is a GPS jump (real trips have them). The line
 * has to pass closer to the stop than a position does, because it cuts across to
 * the next street when the driver turns into it.
 */
const PASS_MAX_OFF_M = 25;
const PASS_MAX_LENGTH_M = 300;
const PASS_MAX_MS = 60_000;
const PASS_MAX_SPEED_M_PER_S = 40;

/** A position of the driver and when the app got it, in ms. */
export interface SeenPosition extends GeoPoint {
  at: number;
  /**
   * The trip's stops at that moment. The driver may have gone by the place of a
   * stop before it was added. Null: not known yet.
   */
  stopIds?: ReadonlyArray<string> | null;
}

/** A stop not marked as left yet. */
export interface PendingStop extends GeoPoint {
  id: string;
  arrived_at?: string | null;
}

/** What the driver's positions say about the stops, by stop id. It only grows. */
export interface StopVisits {
  reached: ReadonlyArray<string>;
  left: ReadonlyArray<string>;
}
export const NO_STOP_VISITS: StopVisits = { reached: [], left: [] };

/**
 * The stops the driver already went on from, with one more position.
 *
 * A stop is marked as left only when the driver taps "Continuar", which is
 * easily forgotten and fails without internet. Still pending, every new route
 * goes back to it and the minutes grow until the dropoff. So a stop also counts
 * as left once the driver was there and is away from it, or at the next one.
 *
 * "There" is the mark of the arrival, a position next to it, or two in a row that
 * went by it, and nothing else: in doubt, the stop is still to come. Being further
 * on along the route does not say it was visited. The driver can be on a street
 * the trip comes back on, one block from the way out, or the rider added the stop
 * behind the driver (#1435 review R1-01). Stops are visited in order: going by a
 * later one on the way to the first is not a visit. Of two stops close together,
 * the driver is at the nearest.
 *
 * `pendingStops` are the ones not left yet, in visit order. `previous` is the
 * position seen before `driver`, if any. The same object comes back when the
 * position changes nothing.
 */
export function followStops(
  visits: StopVisits,
  driver: SeenPosition,
  pendingStops: ReadonlyArray<PendingStop>,
  previous: SeenPosition | null,
): StopVisits {
  const add = (list: ReadonlyArray<string>, id: string) => (list.includes(id) ? list : [...list, id]);
  let { reached, left } = visits;
  // Meters along the line from `previous` at which the driver was at the last stop.
  let fromM = 0;
  for (const [k, stop] of pendingStops.entries()) {
    const awayM = haversineDistance(driver, stop);
    const stopBefore = pendingStops[k - 1];
    if (!stop.arrived_at && !reached.includes(stop.id)) {
      if (awayM <= STOP_REACHED_M && (!stopBefore || awayM <= haversineDistance(driver, stopBefore))) {
        fromM = Infinity;
      } else {
        const passM = previous && wentBy(previous, driver, stop);
        if (passM === null || passM < fromM) break;
        fromM = passM;
      }
    }
    reached = add(reached, stop.id);
    if (stopBefore) left = add(left, stopBefore.id);
    if (awayM > STOP_LEFT_M) left = add(left, stop.id);
  }
  return reached === visits.reached && left === visits.left ? visits : { reached, left };
}

/** Meters from `previous` at which the driver went by the stop on the way to `driver`, or null. */
function wentBy(previous: SeenPosition, driver: SeenPosition, stop: PendingStop): number | null {
  if (previous.stopIds && !previous.stopIds.includes(stop.id)) return null;
  const lengthM = haversineDistance(previous, driver);
  const ms = driver.at - previous.at;
  if (lengthM > PASS_MAX_LENGTH_M || ms > PASS_MAX_MS || lengthM > (PASS_MAX_SPEED_M_PER_S * ms) / 1000) return null;
  const line = projectPointOnPolyline(stop, [previous, driver]);
  return haversineDistance(stop, line.projectedPoint) <= PASS_MAX_OFF_M ? line.distanceAlongRouteM : null;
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
  /**
   * The stops that route was asked to go through, in visit order. A route
   * that was not asked to visit a stop still pending is not measured on: it
   * was fetched before the stop was added or loaded. Leave it out when the
   * caller has no way to know.
   */
  routeStops?: ReadonlyArray<GeoPoint> | null;
  /**
   * The stops the driver has not left yet, in visit order. The guess on the
   * straight line goes through them.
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
   * 'route' when measured on a route asked to go through every stop still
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
  /** Length of that route in meters, or null without one. */
  routeLengthM: number | null;
}

/**
 * How much of the trip is left, from the driver's position.
 *
 * The distance left is measured on the route ahead of the driver when there is
 * one (its length minus what the driver covered since it was fetched), else on
 * the planned route, else guessed on the straight line through the pending
 * stops to the dropoff. A route that was not asked to visit a pending stop is
 * not measured on: the guess is used instead. The progress is the planned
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
  const lengthM = route ? polylineLengthM(route) : null;
  if (route && lengthM != null) {
    const routeStops = input.routeStops;
    const visitsStops = !routeStops || routeVisitsStops(routeStops, stops);
    const alongM = Math.min(lengthM, Math.max(0, metersAlongRoute(driver, route, visitsStops ? routeStops ?? [] : [], stops)));
    routeFraction = lengthM > 0 ? alongM / lengthM : null;
    if (visitsStops) remainingM = lengthM - alongM;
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
  return { remainingM, fraction, measuredOn, routeFraction, routeLengthM: lengthM };
}
