// ============================================================
// Where the driver's own vehicle is drawn, and which way it points (TG-8).
//
// A GPS fix arrives about once a second and is wrong by 5 to 15 metres. Drawn as it
// comes, the vehicle leaves the street, races away when a fix is wrong and spins when
// it stops. This decides, fix by fix, what the map believes. It is only what the
// screen shows: the ride's record keeps every fix, and no distance is measured here
// (the trip has one source of distance, TG-78).
// ============================================================

import {
  bearingBetween,
  haversineDistance,
  lerpCoordinate,
  lerpHeading,
  type GeoPoint,
} from '@tricigo/utils';
import { headingAlong, pointAlong, type MeasuredRoute } from './routeGeometry';

/** Further from the line than this, the driver left the route and is drawn where the GPS says. */
export const ON_ROUTE_M = 30;
/** The same beyond the two ends of the line, where the nearest place is always its tip. */
const PAST_THE_END_M = 12;
/** A fix this little behind the vehicle is GPS noise and does not move it back. */
const NOISE_M = 25;
/** Unless it faces back too: then this is enough for a U-turn. */
const TURNED_BACK_M = 18;
/** Off the route the vehicle turns once it moved this much: a parked phone wanders 2 or 3 metres. */
const MOVED_M = 4;
/** A fix further than this, plus what a car covers in between, is not believed at once. */
const JUMP_M = 25;
const FASTEST_MPS = 40;
/** After this long without a position nobody knows which way the vehicle came. */
const SILENCE_MS = 10_000;
/** What a car covers in town, to say how far along the route it may be after a silence. */
const TOWN_MPS = 20;
/** A route is asked for from where the driver is: this close to its first point, it has just begun. As far as the GPS may be from the line. */
const JUST_BEGUN_M = ON_ROUTE_M;
/** How long a fix that is not believed waits for another one to say otherwise. */
export const DOUBT_MS = 3000;

export interface VehicleFix extends GeoPoint {
  /** Course over the ground from the GPS, null when it is not known. */
  heading: number | null;
  /** When the phone heard it, milliseconds. */
  at: number;
}

export interface Vehicle {
  coordinate: GeoPoint;
  /** Null until the GPS or the route says which way it points. */
  heading: number | null;
  /** The line it drives, null when there is none. */
  route: MeasuredRoute | null;
  onRoute: boolean;
  /** Metres of the route behind the vehicle. Kept while it is off the route. */
  drivenM: number;
  /** Which pass of the route it is on: `guessed` when no fix has said yet which way it goes. */
  pass: 'unknown' | 'guessed' | 'known';
  /** The last time it was on the route: what it drove after that, nobody saw. */
  onRouteAt: number;
  /** -1 while it drives the line backwards: a U-turn, before the route is worked out again. */
  direction: 1 | -1;
  /** Whether it turned with the line on the way here. Stopped, it keeps its heading. */
  turnsWithLine: boolean;
  /** The last fix that was believed. */
  fix: VehicleFix;
  /** The last fix that surely was a movement. */
  movedAt: GeoPoint;
  /** A strange fix, believed only if the next one agrees or if none comes. */
  doubt: { fix: VehicleFix; strangeM: number } | null;
}

function reachable(from: VehicleFix, to: VehicleFix): boolean {
  const seconds = Math.max(0, to.at - from.at) / 1000;
  return haversineDistance(from, to) <= JUMP_M + FASTEST_MPS * seconds;
}

/** Degrees between two headings, 0 to 180. */
function apart(a: number, b: number): number {
  return Math.abs(((a - b + 540) % 360) - 180);
}

const METRES_PER_DEGREE = 111_195;

/** Which way the driver goes, null while the phone does not know: then it says 0, or less. */
function facing({ heading }: { heading: number | null }): number | null {
  return heading !== null && heading > 0 ? heading : null;
}

/** What is known of the way over a route: how far it got, which way, and what it may have driven unseen since. */
interface Reached {
  alongM: number;
  direction: 1 | -1;
  unseenM: number;
  /** Further ahead than this nobody gets since it was last on the line: the same street, on a later pass. */
  mostM: number;
}

/** Of the vehicle on its own route. Null while its pass is not known: 0 metres is not something it drove. */
function reachedBy(vehicle: Vehicle, at: number): Reached | null {
  if (vehicle.pass === 'unknown') return null;
  const silentMs = at - vehicle.onRouteAt;
  // 0 while the fixes arrive one after the other.
  const unseenM = silentMs > SILENCE_MS ? (silentMs / 1000) * TOWN_MPS : 0;
  const mostM = JUMP_M + (FASTEST_MPS * Math.max(0, silentMs)) / 1000;
  return { alongM: vehicle.drivenM, direction: vehicle.direction, unseenM, mostM };
}

/**
 * Metres along the route of a position that is on it, or null. A route can go over the same
 * street twice (out to a stop and back), and the two passes are closer to each other than the
 * GPS is to the truth. Of the places near the position wins the one that costs least:
 * - With a way already driven over this route, the closest one, counting also the way from there,
 *   twice if it is backwards, and whether the vehicle faces back. After a silence the way ahead
 *   that it had time to drive hardly counts: with ten minutes without GPS, what it had driven
 *   before kept it on the wrong arm of a U.
 * - On a route it has not driven, the closest one that goes where the vehicle does. Only where
 *   the route begins is its start more likely than a later pass of the same street. If the
 *   vehicle is before that start, it is not on the route yet: null, and not the later pass, which
 *   would take off the map a stop that nobody has been to.
 */
function locate(route: MeasuredRoute, position: GeoPoint, heading: number | null, reached: Reached | null): number | null {
  const kx = METRES_PER_DEGREE * Math.cos((position.latitude * Math.PI) / 180);
  const { points, atM } = route;
  let place: number | null = null;
  let cheapest = Infinity;
  let justBegun = false;
  let notYetOnIt = false;
  for (let i = 0; i < points.length - 1; i += 1) {
    const ax = (points[i]!.longitude - position.longitude) * kx;
    const ay = (points[i]!.latitude - position.latitude) * METRES_PER_DEGREE;
    if (i === 0) justBegun = Math.hypot(ax, ay) <= JUST_BEGUN_M;
    const dx = (points[i + 1]!.longitude - position.longitude) * kx - ax;
    const dy = (points[i + 1]!.latitude - position.latitude) * METRES_PER_DEGREE - ay;
    const square = dx * dx + dy * dy;
    if (square === 0) continue;
    const share = -(ax * dx + ay * dy) / square;
    const t = Math.min(1, Math.max(0, share));
    let asideM = Math.hypot(ax + dx * t, ay + dy * t);
    // Metres before the first point of the line, or after the last one, along it.
    const beyondM = (i === 0 && share < 0) || (i === points.length - 2 && share > 1) ? Math.abs(share - t) * Math.sqrt(square) : 0;
    const past = beyondM > PAST_THE_END_M;
    const beforeStart = i === 0 && share < 0 && justBegun && !reached;
    if (asideM > ON_ROUTE_M || (past && !beforeStart)) continue;
    // Both passes of a street are as far to the side, however far before the start the GPS puts it.
    if (beforeStart) asideM = Math.sqrt(Math.max(0, asideM * asideM - beyondM * beyondM));
    const alongM = atM[i]! + t * (atM[i + 1]! - atM[i]!);
    const turned = heading === null ? 0 : apart(heading, (Math.atan2(dx, dy) * 180) / Math.PI);
    let cost = asideM;
    if (reached) {
      const aheadM = (alongM - reached.alongM) * reached.direction;
      if (aheadM > reached.mostM) continue;
      cost += aheadM < 0 ? -0.2 * aheadM : 0.1 * Math.max(0, aheadM - reached.unseenM) + 0.002 * Math.min(aheadM, reached.unseenM);
      if (turned > 120) cost += 10;
    } else {
      // As far as the GPS goes wrong. And between two that are the same, the first one.
      cost += (20 * turned) / 180 + alongM * 1e-4;
      if (justBegun && alongM > JUST_BEGUN_M) cost += 25;
    }
    if (cost < cheapest) {
      cheapest = cost;
      place = alongM;
      notYetOnIt = beforeStart && past;
    }
  }
  return notYetOnIt ? null : place;
}

/** Metres the place is behind the vehicle, in the direction it drives. */
function metresBehind(vehicle: Vehicle, alongM: number): number {
  return (vehicle.drivenM - alongM) * vehicle.direction;
}

/** How far a fix is from what was to be expected, or null when there is nothing strange in it. */
function strangeness(vehicle: Vehicle, fix: VehicleFix): number | null {
  if (!reachable(vehicle.fix, fix)) return Infinity;
  if (!vehicle.route || !vehicle.onRoute) return null;
  const alongM = locate(vehicle.route, fix, fix.heading, reachedBy(vehicle, fix.at));
  if (alongM === null) return null;
  const behindM = metresBehind(vehicle, alongM);
  const facesBack =
    fix.heading !== null && apart(fix.heading, lineHeading(vehicle.route, alongM, vehicle.direction)) > 120;
  return behindM > (facesBack ? TURNED_BACK_M : NOISE_M) ? behindM : null;
}

function lineHeading(route: MeasuredRoute, alongM: number, direction: 1 | -1): number {
  const heading = headingAlong(route, alongM);
  return direction === 1 ? heading : (heading + 180) % 360;
}

/** Against the line only when it clearly faces the other way: a crossing street says nothing. */
function directionOver(route: MeasuredRoute, alongM: number, facing: number, before: 1 | -1): 1 | -1 {
  const degrees = apart(facing, headingAlong(route, alongM));
  if (degrees > 120) return -1;
  return degrees < 60 ? 1 : before;
}

/** The same vehicle without what it had driven, for when that says nothing of where it is now. */
const lost = (vehicle: Vehicle): Vehicle => ({ ...vehicle, onRoute: false, pass: 'unknown' });

/** `believed`: it was strange and is true all the same, so a fix behind the vehicle moves it back. */
function place(prev: Vehicle | null, fix: VehicleFix, route: MeasuredRoute | null, believed = false): Vehicle {
  const same = prev !== null && prev.route === route ? prev : null;
  const reached = same && reachedBy(same, fix.at);
  const goes = facing(fix) ?? (prev?.pass === 'known' ? prev.heading : null);
  const alongM = route && locate(route, fix, reached ? fix.heading : goes, reached);
  const moved = prev === null || haversineDistance(prev.movedAt, fix) >= MOVED_M;
  const known = { route, fix, movedAt: moved ? fix : prev.movedAt, doubt: null };

  if (route === null || alongM === null) {
    return {
      ...known,
      coordinate: { latitude: fix.latitude, longitude: fix.longitude },
      heading: (moved ? fix.heading : null) ?? prev?.heading ?? null,
      onRoute: false,
      drivenM: same ? same.drivenM : 0,
      pass: same ? same.pass : 'unknown',
      onRouteAt: same ? same.onRouteAt : fix.at,
      direction: same ? same.direction : 1,
      turnsWithLine: false,
    };
  }

  const behind = same !== null && same.onRoute && metresBehind(same, alongM) > 0;
  const drivenM = behind && !believed ? same.drivenM : alongM;
  let direction: 1 | -1 = same ? same.direction : 1;
  // It really went back over the line, or it came back to it from another street.
  if (same && (believed || !same.onRoute)) {
    const facing = fix.heading ?? (moved ? bearingBetween(same.movedAt, fix) : null);
    if (facing !== null) direction = directionOver(route, alongM, facing, direction);
  }
  const turnsWithLine = same !== null && (same.onRoute ? Math.abs(drivenM - same.drivenM) >= 0.5 : moved);
  return {
    ...known,
    coordinate: pointAlong(route, drivenM),
    heading: (turnsWithLine ? null : prev?.heading ?? fix.heading) ?? lineHeading(route, drivenM, direction),
    onRoute: true,
    drivenM,
    pass: reached ? same!.pass : goes === null ? 'guessed' : 'known',
    onRouteAt: fix.at,
    direction,
    turnsWithLine,
  };
}

/** The vehicle after a GPS fix, or on another route with the fix it already had. */
export function nextVehicle(prev: Vehicle | null, fix: VehicleFix, route: MeasuredRoute | null): Vehicle {
  if (!prev) return place(null, fix, route);
  const here = prev.route === route ? prev : { ...place(prev, prev.fix, route), doubt: prev.doubt };
  if (fix === here.fix || fix === here.doubt?.fix) return here;
  // The first fix that says which way it goes chooses the pass again.
  const chooses = here.pass === 'guessed' && facing(fix) !== null;
  const strangeM = strangeness(chooses ? lost(here) : here, fix);
  const from = chooses || strangeM === Infinity ? lost(here) : here;
  if (strangeM === null) return place(from, fix, route);
  // The second one agrees: the same jump, as far behind, or further back on the way it came.
  const agrees =
    here.doubt !== null &&
    reachable(here.doubt.fix, fix) &&
    (strangeM > NOISE_M || strangeM >= here.doubt.strangeM + MOVED_M);
  return agrees ? place(from, fix, route, true) : { ...here, doubt: { fix, strangeM } };
}

/** Nothing contradicted the strange fix in `DOUBT_MS`: it was true. */
export function settleDoubt(vehicle: Vehicle): Vehicle {
  const { doubt } = vehicle;
  if (!doubt) return vehicle;
  if (doubt.strangeM <= NOISE_M) return { ...vehicle, doubt: null };
  return place(doubt.strangeM === Infinity ? lost(vehicle) : vehicle, doubt.fix, vehicle.route, true);
}

/**
 * The vehicle after some time without a position. Nothing is strange then, but it knows which
 * line it was driving, how far and which way: a route can go twice over the same street.
 */
export function vehicleBack(last: Vehicle, fix: VehicleFix, route: MeasuredRoute | null): Vehicle {
  return place({ ...last, onRoute: false }, fix, route);
}

// ── Between two fixes ────────────────────────────────────────

/** What one frame of the map draws. */
export interface VehicleFrame {
  coordinate: GeoPoint;
  heading: number;
  route: MeasuredRoute | null;
  drivenM: number;
}

/** A glide longer than this would race across the map: the app was in the background. */
const GLIDE_MAX_M = 400;
/** Then only this is a glide: a phone that waits at a light says nothing until it moves again. */
const SILENT_GLIDE_M = 60;
/** The share of a glide in which the heading catches up. */
const TURN_SHARE = 0.3;

/** Where the frame on screen is along the vehicle's line, null when it is not beside it. */
function startOn(to: Vehicle, from: VehicleFrame): number | null {
  if (!to.route) return null;
  if (from.route === to.route) return from.drivenM;
  // On another line until now: of the places beside it, the one the vehicle comes from.
  return locate(to.route, from.coordinate, from.heading, { alongM: to.drivenM, direction: 1, unseenM: 0, mostM: Infinity });
}

/** Metres a glide draws. Along the line: the two arms of a U are 100 m apart, and 2 km of street. */
function glideM(from: VehicleFrame, to: Vehicle, startM: number | null): number {
  const straightM = haversineDistance(from.coordinate, to.coordinate);
  return startM === null ? straightM : Math.max(straightM, Math.abs(to.drivenM - startM));
}

/** Whether the vehicle appears in its next place, with nothing drawn on the way there. */
export function jumps(from: VehicleFrame, to: Vehicle, silentMs: number): boolean {
  return glideM(from, to, startOn(to, from)) > (silentMs > SILENCE_MS ? SILENT_GLIDE_M : GLIDE_MAX_M);
}

/**
 * The frame at `t` (0 to 1) of the way from the frame on screen to the vehicle. On the
 * route it goes along the line, round the corners, and the line shrinks with it.
 */
export function vehicleFrame(from: VehicleFrame | null, to: Vehicle, t: number): VehicleFrame {
  const { route } = to;
  const heading = to.heading ?? 0;
  const startM = from && startOn(to, from);
  if (!from || t >= 1 || glideM(from, to, startM) > GLIDE_MAX_M) {
    return { coordinate: to.coordinate, heading, route, drivenM: to.drivenM };
  }
  const progress = Math.max(0, t);
  const turn = Math.min(1, progress / TURN_SHARE);

  const start = route && startM !== null ? pointAlong(route, startM) : null;
  const drivenM = startM === null ? to.drivenM : startM + (to.drivenM - startM) * progress;
  if (!route || !start || !to.onRoute || haversineDistance(from.coordinate, start) > ON_ROUTE_M) {
    return {
      coordinate: lerpCoordinate(from.coordinate, to.coordinate, progress),
      heading: lerpHeading(from.heading, heading, turn),
      route,
      drivenM,
    };
  }

  const onLine = pointAlong(route, drivenM);
  // From beside the line (it was off the route, or the route is new) it closes in on it.
  const aside = 1 - progress;
  return {
    coordinate: {
      latitude: onLine.latitude + (from.coordinate.latitude - start.latitude) * aside,
      longitude: onLine.longitude + (from.coordinate.longitude - start.longitude) * aside,
    },
    heading: lerpHeading(from.heading, to.turnsWithLine ? lineHeading(route, drivenM, to.direction) : heading, turn),
    route,
    drivenM,
  };
}
