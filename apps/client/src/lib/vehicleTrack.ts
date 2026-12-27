// ============================================================
// Where the driver's vehicle is drawn, one GPS sample at a time (TG-8).
//
// A sample is not a place on the map. It can be some metres off the street, go
// back while the vehicle waits at a light, jump half a kilometre for one second,
// or say "heading 0" when it does not know the heading (get_driver_position_v2
// answers COALESCE(heading, 0), and Android reports 0 for a phone that is not
// moving). This turns samples into what the rider sees: the vehicle on the line
// it is driving, looking where it goes, and how much of that line is behind it.
//
// The line and the vehicle come from the same number (`alongM`), so the part
// already driven ends exactly under the vehicle, also in a curve.
// ============================================================

import { bearingBetween, haversineDistance, projectPointOnPolylineWithin, smoothHeading, type GeoPoint } from '@tricigo/utils';
import { isFinitePoint } from './mapGeometry';

/** A line on the map, measured once. */
export interface RoutePath {
  points: GeoPoint[];
  /** Metres from the start of the line to each of its points. */
  at: number[];
  lengthM: number;
}

export function routePath(points: ReadonlyArray<GeoPoint> | null | undefined): RoutePath | null {
  const finite = (points ?? []).filter(isFinitePoint);
  if (finite.length < 2) return null;
  const at = [0];
  for (let i = 1; i < finite.length; i++) at.push(at[i - 1]! + haversineDistance(finite[i - 1]!, finite[i]!));
  const lengthM = at[at.length - 1]!;
  return lengthM > 0 ? { points: finite, at, lengthM } : null;
}

const clampToPath = (path: RoutePath, m: number) => Math.min(path.lengthM, Math.max(0, m));

/** The point `m` metres along the line. */
export function pointAt(path: RoutePath, m: number): GeoPoint {
  const metres = clampToPath(path, m);
  let i = 0;
  while (i < path.points.length - 2 && path.at[i + 1]! <= metres) i++;
  const a = path.points[i]!;
  const b = path.points[i + 1]!;
  const length = path.at[i + 1]! - path.at[i]!;
  const t = length > 0 ? (metres - path.at[i]!) / length : 0;
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * t,
    longitude: a.longitude + (b.longitude - a.longitude) * t,
  };
}

/** Half a vehicle's length on the road: it turns through a corner, it does not tick at the vertex. */
const HEADING_REACH_M = 6;

/** Where a vehicle `m` metres along the line is looking when it goes to the end of it. */
export function headingAt(path: RoutePath, m: number): number {
  const metres = clampToPath(path, m);
  const reach = Math.min(HEADING_REACH_M, path.lengthM / 2);
  const middle = Math.min(path.lengthM - reach, Math.max(reach, metres));
  return bearingBetween(pointAt(path, middle - reach), pointAt(path, middle + reach));
}

const lookingAt = (path: RoutePath, m: number, faces: Way) => (headingAt(path, m) + (faces === 1 ? 0 : 180)) % 360;

export interface VehicleSample {
  position: GeoPoint;
  /** What the phone said. 0, null and negative values can all mean "I do not know". */
  heading: number | null | undefined;
  /** When this phone got it, in ms. */
  at: number;
  /** When it is looked at, if that is later: the same sample again, because no other came. */
  now?: number;
  /** It is the last one kept on the phone, from before the app was opened. */
  cached?: boolean;
}

/** 1: to the end of the line. -1: back along it. */
type Way = 1 | -1;

/** Positions that say, one after another, that the vehicle went against the way it was going. */
interface Turn {
  /** When the first one came, and how many there are. */
  at: number;
  times: number;
  /** The place along the line of the one that went back the least. */
  nearM: number;
  /** How many in a row, up to now, are too much for a phone that only wanders, and when the first of them came. */
  sure: number;
  sureAt: number | null;
}

export interface VehicleTrack {
  /** Where the vehicle is drawn. */
  position: GeoPoint;
  /** Where it looks, or null while nothing has said it. */
  heading: number | null;
  path: RoutePath | null;
  /** Metres along `path` where the vehicle is, or null when it is off the line. */
  alongM: number | null;
  /** Metres of `path` that are not drawn any more. Kept while the vehicle is off the line. */
  behindM: number;
  /** Which way it goes along `path`, from which place on, and which way it is drawn looking. */
  way: Way;
  turnedM: number;
  faces: Way;
  /** It may have turned around: the next positions say it. */
  turn: Turn | null;
  /** The last good sample and when it came, also if the vehicle did not move with it: the next one is measured from here. */
  fix: GeoPoint;
  at: number;
  /** A sample too far to be true, or on another stretch of the line, waiting for another one that says the same. */
  doubt: { position: GeoPoint; at: number } | null;
  /** The sample was the one kept on the phone: nothing is too far from it. */
  cached: boolean;
  /** The place along `path` was chosen without the trip bar: its first word on this line counts. */
  guessed: boolean;
}

/** The driver is on the line up to here, and off it once further than the second number. */
const ON_LINE_M = 30;
const OFF_LINE_M = 40;
/** How far back on the line the vehicle is looked for first. */
const LOOK_BACK_M = 100;
/** How far along the street a phone wanders while the vehicle waits. */
const WANDER_M = 30;
/** One position is a jump of the GPS. This many, one after another, are not. */
const TURN_POSITIONS = 3;
/** When the phone does not say where it looks: this far the other way, it has turned around. */
const TURNED_M = 50;
/** Where the phone has been all this time, positions apart, is where the vehicle is, however few metres it is. */
const SETTLED = { ms: 15_000, times: 5 } as const;
/** Less than this is not a movement: the vehicle keeps looking where it was. */
const MOVED_M = 8;
/** Nobody in Havana drives faster than this (160 km/h), and a phone's fix is good to this. */
const MAX_SPEED_MS = 45;
const FIX_ERROR_M = 150;
/** A jump nobody confirmed in this time is where the driver is. */
export const DOUBT_MS = 5_000;

const knownHeading = (heading: number | null | undefined): number | null =>
  typeof heading === 'number' && Number.isFinite(heading) && heading > 0 && heading <= 360 ? heading % 360 : null;

/** As far as any vehicle gets in that time. */
const reachM = (ms: number) => Math.max(FIX_ERROR_M, (MAX_SPEED_MS * Math.max(0, ms)) / 1000);
/** The same along a line, which has corners: round one, the way is up to 1.4 times the straight one. */
const lineReachM = (ms: number) => 1.5 * reachM(ms);

/**
 * Whether a vehicle that is `metres` away from where it was, `ms` later, can have come `alongM`
 * along the line. A route goes out and comes back, so two streets a hundred metres apart can be
 * kilometres apart on the line: being near both does not mean having driven what is in between.
 */
const sameStretch = (alongM: number, metres: number, ms: number) =>
  alongM <= FIX_ERROR_M + 2 * metres && alongM <= lineReachM(ms);

function placeOnPath(path: RoutePath, sample: GeoPoint, lastM: number | null): { alongM: number; offM: number } {
  const look = (window: Parameters<typeof projectPointOnPolylineWithin>[2]) => {
    const found = projectPointOnPolylineWithin(sample, path.points, window);
    return { alongM: clampToPath(path, found.distanceAlongRouteM), offM: haversineDistance(sample, found.projectedPoint) };
  };
  if (lastM == null) return look({});
  // First around where it was, so a street driven out and back keeps its pass; then anywhere.
  const near = look({ fromM: lastM - LOOK_BACK_M, toM: lastM + 400, nearM: ON_LINE_M, lastM });
  if (near.offM <= ON_LINE_M) return near;
  const anywhere = look({});
  return anywhere.offM < near.offM ? anywhere : near;
}

/** Which way along the line the phone says it looks, or 0 if it does not say. */
function saidWay(path: RoutePath, m: number, heading: number | null | undefined): Way | 0 {
  const said = knownHeading(heading);
  if (said === null) return 0;
  const apart = Math.abs(((said - headingAt(path, m) + 540) % 360) - 180);
  return apart < 60 ? 1 : apart > 120 ? -1 : 0;
}

/**
 * The place along the line of a position that is on it. Going on is followed at once. Against its
 * way, a phone that waits at a light goes back some metres all the time, and one jump of the GPS
 * goes back any number of them: the vehicle stays where it is until several positions in a row say
 * the same, or nothing else comes for a while. From there on back is its way, and it is followed
 * position by position until it turns around again.
 */
function alongStreet(prev: VehicleTrack, sample: VehicleSample, path: RoutePath, rawM: number): { alongM: number; way: Way; turn: Turn | null } {
  const { behindM, way, turn: before } = prev;
  const against = (behindM - rawM) * way;
  if (against <= 0) return { alongM: rawM, way, turn: null };
  if (against < MOVED_M) return { alongM: behindM, way, turn: null };

  // The map looks at the same position again when a line or a heading changes: that is not one more.
  const again = before !== null && prev.fix === sample.position;
  const sure = against > WANDER_M || saidWay(path, rawM, sample.heading) === -way;
  const turn: Turn = again ? before : {
    at: before?.at ?? sample.at,
    times: (before?.times ?? 0) + 1,
    nearM: before && (before.nearM - rawM) * way > 0 ? before.nearM : rawM,
    sure: sure ? (before?.sure ?? 0) + 1 : 0,
    sureAt: sure ? before?.sureAt ?? sample.at : null,
  };
  const now = sample.now ?? sample.at;
  if (turn.sure >= TURN_POSITIONS || (turn.sureAt !== null && now - turn.sureAt >= DOUBT_MS)) {
    // One position alone says where the vehicle is, not that it turned around.
    return { alongM: rawM, way: turn.sure > 1 ? (-way as Way) : way, turn: null };
  }
  if (turn.times >= SETTLED.times && now - turn.at >= SETTLED.ms) return { alongM: turn.nearM, way, turn: null };
  return { alongM: behindM, way, turn };
}

/**
 * It would go back along the line, and the trip bar, which knows the stops, says it is further on:
 * it comes back from a stop by the street it took there. The nearest place is the way out again, and
 * the vehicle was drawn going back to the start with the street it had driven in front of it. Asked
 * only here, once several positions said that it turned: one of them beside a U-turn moves the bar too.
 */
function comesBack(prev: VehicleTrack, sample: VehicleSample, path: RoutePath, backM: number, hintM: number | null): { alongM: number; way: Way; turn: null } | null {
  if (hintM === null || hintM <= prev.behindM) return null;
  // Only over what is ahead of it: the two ways of a street are as near as each other.
  const found = projectPointOnPolylineWithin(sample.position, path.points, { fromM: prev.behindM, toM: hintM + FIX_ERROR_M });
  const alongM = clampToPath(path, found.distanceAlongRouteM);
  const there = haversineDistance(sample.position, found.projectedPoint) <= ON_LINE_M
    && alongM - backM > WANDER_M && alongM - prev.behindM <= lineReachM(sample.at - (prev.turn?.at ?? prev.at));
  return there && saidWay(path, alongM, sample.heading) !== -1 ? { alongM, way: 1, turn: null } : null;
}

/**
 * The next track. `path` is the line the driver is on now (the way to the pickup, then the
 * trip), and `hint` the share of it already behind according to the trip bar, which knows
 * the stops: on a road driven out and back it says which of the two passes this is.
 */
export function trackVehicle(
  prev: VehicleTrack | null,
  sample: VehicleSample | null,
  path: RoutePath | null,
  hint: number | null = null,
): VehicleTrack | null {
  if (!sample || !isFinitePoint(sample.position)) return prev && rebase(prev, path, hint);

  const ms = prev ? sample.at - prev.at : 0;
  const metres = prev ? haversineDistance(prev.fix, sample.position) : 0;
  const since = prev?.doubt && haversineDistance(prev.doubt.position, sample.position) <= FIX_ERROR_M ? prev.doubt : null;
  // The same place again, or nothing else for a while: that is where the driver is.
  const confirmed = since !== null && ((sample.now ?? sample.at) - since.at >= DOUBT_MS || since.position !== sample.position);
  const believed = !prev || prev.cached || confirmed;
  const doubt = since ?? { position: sample.position, at: sample.at };
  if (!believed && metres > reachM(ms)) return { ...rebase(prev, path, hint), doubt };

  const hintM = path && hint != null && Number.isFinite(hint) ? clampToPath(path, hint * path.lengthM) : null;
  // The bar measures a line once it is drawn, one render later: until then the pass is a guess.
  const samePath = !!prev && prev.path === path && !(prev.guessed && hintM !== null);
  const guessed = samePath ? prev!.guessed : hintM === null;
  const cached = sample.cached ?? false;
  if (path) {
    const lastM = samePath ? prev!.behindM : hintM;
    const { alongM: rawM, offM } = placeOnPath(path, sample.position, lastM);
    const wasOnLine = samePath && prev!.alongM !== null;
    if (offM <= (wasOnLine ? OFF_LINE_M : ON_LINE_M)) {
      if (samePath && !believed && !sameStretch(Math.abs(rawM - prev!.behindM), metres, ms)) {
        // On the street of another stretch. The vehicle is where the phone says; that everything in
        // between is behind, the next sample has to say.
        return { ...offLine(prev, sample), path, alongM: null, behindM: prev!.behindM, way: prev!.way, turnedM: prev!.turnedM, guessed, doubt };
      }
      const street = samePath && !confirmed && !prev!.cached
        ? alongStreet(prev!, sample, path, rawM)
        : { alongM: rawM, way: 1 as const, turn: null };
      const { alongM, way, turn } = (samePath && street.alongM < prev!.behindM - MOVED_M && comesBack(prev!, sample, path, street.alongM, hintM)) || street;
      const faced = samePath ? prev!.faces : 1;
      const turnedM = samePath && way !== prev!.way ? prev!.behindM : prev?.turnedM ?? 0;
      const said = saidWay(path, alongM, sample.heading);
      const faces = said === way || (said === 0 && Math.abs(alongM - turnedM) >= TURNED_M) ? way : faced;
      return {
        position: pointAt(path, alongM),
        heading: lookingAt(path, alongM, faces),
        path, alongM, behindM: alongM, way, turnedM, faces, turn, guessed,
        fix: sample.position, at: sample.at, cached, doubt: null,
      };
    }
    // Off the line: the vehicle is where the phone says, and the line stays as it was.
    return {
      ...offLine(prev, sample),
      path, alongM: null, behindM: samePath ? prev!.behindM : hintM ?? rawM, way: samePath ? prev!.way : 1, turnedM: samePath ? prev!.turnedM : 0, guessed,
    };
  }
  return { ...offLine(prev, sample), path: null, alongM: null, behindM: 0, way: 1, turnedM: 0, guessed };
}

function offLine(prev: VehicleTrack | null, sample: VehicleSample): Pick<VehicleTrack, 'position' | 'heading' | 'faces' | 'turn' | 'fix' | 'at' | 'cached' | 'doubt'> {
  const said = knownHeading(sample.heading);
  const rest = { faces: 1 as const, turn: null, fix: sample.position, at: sample.at, cached: sample.cached ?? false, doubt: null };
  if (!prev) return { position: sample.position, heading: said, ...rest };
  // A vehicle that waits is drawn still: its GPS walks some metres around it all the time.
  if (haversineDistance(prev.position, sample.position) < MOVED_M) {
    return { position: prev.position, heading: prev.heading ?? said, ...rest };
  }
  const heading = smoothHeading(said ?? bearingBetween(prev.position, sample.position), prev.heading);
  return { position: sample.position, heading, ...rest };
}

/** The same place of the driver, on another line (or on none). */
function rebase(prev: VehicleTrack, path: RoutePath | null, hint: number | null): VehicleTrack {
  if (prev.path === path && !(prev.guessed && hint !== null)) return prev;
  const next = trackVehicle({ ...prev, path: null, alongM: null, behindM: 0 }, { position: prev.fix, heading: null, at: prev.at, cached: prev.cached }, path, hint);
  return next ? { ...next, heading: next.alongM === null ? prev.heading : next.heading, doubt: prev.doubt } : prev;
}

/** Nothing the rider could see changed. */
export function sameTrack(a: VehicleTrack | null, b: VehicleTrack | null): boolean {
  if (a === b) return true;
  return !!a && !!b && a.path === b.path && a.behindM === b.behindM && a.alongM === b.alongM && a.heading === b.heading
    && a.position.latitude === b.position.latitude && a.position.longitude === b.position.longitude;
}

/** What is drawn at one moment of the way between two samples. */
export type VehicleShown = Pick<VehicleTrack, 'position' | 'heading' | 'path' | 'alongM' | 'behindM' | 'at'>;

/** Further than this the vehicle appears in its place instead of flying across the city. */
const GLIDE_MAX_M = 2_000;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** From one heading to the other by the short way round. */
function turn(from: number | null, to: number | null, t: number): number | null {
  if (from === null || to === null) return to;
  const arc = ((to - from + 540) % 360) - 180;
  return (from + arc * t + 360) % 360;
}

/**
 * The way from what is drawn to the new sample, for `t` from 0 to 1: along the street when
 * both are on the line, straight when they are not. Null when there is nothing to glide, and
 * when the vehicle cannot have come that way in that time: it appears in its place.
 */
export function glideTo(from: VehicleShown, to: VehicleTrack): ((t: number) => VehicleShown) | null {
  const metres = haversineDistance(from.position, to.position);
  const ms = to.at - from.at;
  if (!(metres <= Math.min(GLIDE_MAX_M, reachM(ms)))) return null;
  const { path } = to;
  const at = (t: number) => mix(from.at, to.at, t);
  if (path && to.alongM !== null) {
    const end = to.alongM;
    // Another line (the live route asked again, the trip after the pickup): from the same spot on it.
    const start = from.path === path && from.alongM !== null ? from.alongM : placeNear(path, from.position, end, ms);
    if (start !== null) {
      const wayM = Math.abs(end - start);
      if (wayM > GLIDE_MAX_M || !sameStretch(wayM, metres, ms)) return null;
      return (t) => {
        const alongM = mix(start, end, t);
        return { position: pointAt(path, alongM), heading: turn(from.heading, lookingAt(path, alongM, to.faces), Math.min(1, t * 3)), path, alongM, behindM: alongM, at: at(t) };
      };
    }
  }
  if (metres === 0 && from.heading === to.heading && from.path === path && from.behindM === to.behindM) return null;
  // Back on the line much further on, what is left starts where the vehicle joins it.
  const behind = from.path === path && sameStretch(Math.abs(to.behindM - from.behindM), metres, ms) ? from.behindM : to.behindM;
  return (t) => ({
    position: {
      latitude: mix(from.position.latitude, to.position.latitude, t),
      longitude: mix(from.position.longitude, to.position.longitude, t),
    },
    heading: turn(from.heading, to.heading, t),
    path,
    alongM: t < 1 ? null : to.alongM,
    behindM: mix(behind, to.behindM, t),
    at: at(t),
  });
}

/** Metres along the line of a point that is on it, just before `endM`. */
function placeNear(path: RoutePath, point: GeoPoint, endM: number, ms: number): number | null {
  const { distanceAlongRouteM, projectedPoint } = projectPointOnPolylineWithin(point, path.points, { fromM: endM - lineReachM(ms), toM: endM + 50 });
  return haversineDistance(point, projectedPoint) <= ON_LINE_M ? clampToPath(path, distanceAlongRouteM) : null;
}
