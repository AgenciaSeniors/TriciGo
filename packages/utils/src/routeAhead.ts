// ============================================================
// TG-69: the part of a route still ahead of the vehicle, for the rider's map.
//
// A route can pass next to itself: up one side of an avenue and down the other,
// around a block, out to a stop and back. There the position alone does not say
// on which pass the vehicle is, and choosing the wrong one hides road that is
// still to be driven. So the rules are:
//   - drawing a bit of road already driven is fine; hiding road ahead is not.
//     Of the passes near the position, the earliest one counts;
//   - the vehicle gets to a later pass by being matched along the road between
//     the two, in order;
//   - nothing is for good. After positions were lost, or on a wrong one, the cut
//     may jump over a stretch, but the place it jumped from is remembered until
//     the new one is surely behind, and a position that fits there brings it
//     back.
// With a GPS error of up to ON_ROUTE_M the cut never passes the vehicle by more
// than that error, whatever the route (see `followRoute`).
// ============================================================

import { haversineDistance, type GeoPoint } from './geo';

/** The vehicle is on the stretches of the route this close to its position. A
 *  live route is fetched again when the driver is this far from it. */
const ON_ROUTE_M = 35;

/** Road counts as driven once positions were matched, in order, this much past
 *  it. One position too far ahead along the road then leaves nothing behind. */
const SURELY_DRIVEN_M = 200;

/** Road between two points over the straight line between them, at most, while
 *  the marker glides from one position to the next (a right-angle corner). */
const GLIDE_DETOUR = 1.5;

const M_PER_DEG = (6_371_000 * Math.PI) / 180;

/** Distances are in meters along the route, from its first point. */
interface Stretch {
  fromM: number;
  toM: number;
}

/**
 * Positions matched along the route in order, without a gap. The vehicle is
 * somewhere between `fromM` and `toM`: not before the first place its last
 * position allows, nor past the road covered so far.
 */
interface MatchedRun extends Stretch {
  position: GeoPoint;
  /** `fromM` when the run began. */
  startM: number;
  /** More than one position. A place jumped to and seen only once may be a
   *  wrong position. */
  confirmed: boolean;
}

export interface RouteProgress {
  /** Where the vehicle is along the route. */
  cutM: number;
  /** False when the last position was not on the route: the cut stayed. */
  onRoute: boolean;
  /** The current run, last, after the ones it jumped from. */
  runs: MatchedRun[];
}

interface MeasuredRoute {
  points: GeoPoint[];
  /** Meters from the first point to each point. */
  cum: number[];
}

function isPoint(p: GeoPoint | null | undefined): p is GeoPoint {
  return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

/** The route without unreadable points, or null when no line is left. */
function measureRoute(route: readonly GeoPoint[] | null | undefined): MeasuredRoute | null {
  const points = (route ?? []).filter(isPoint);
  if (points.length < 2) return null;
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1]! + haversineDistance(points[i - 1]!, points[i]!));
  return { points, cum };
}

/** Meters east and north of `origin` (flat, which is exact enough for a city). */
function offset(p: GeoPoint, origin: GeoPoint): [number, number] {
  return [
    (p.longitude - origin.longitude) * M_PER_DEG * Math.cos((origin.latitude * Math.PI) / 180),
    (p.latitude - origin.latitude) * M_PER_DEG,
  ];
}

/** Fraction of the segment a→b closest to `p` (0 to 1), and how far it is. */
function closestOnSegment(p: GeoPoint, a: GeoPoint, b: GeoPoint, minT = 0, maxT = 1): { t: number; offM: number } {
  const [ax, ay] = offset(a, p);
  const [bx, by] = offset(b, p);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = Math.min(maxT, Math.max(minT, len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0));
  return { t, offM: Math.hypot(ax + t * dx, ay + t * dy) };
}

/** The stretches of the route within ON_ROUTE_M of a position, in order. */
function stretchesNear({ points, cum }: MeasuredRoute, position: GeoPoint): Stretch[] {
  const near: Stretch[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const lengthM = cum[i + 1]! - cum[i]!;
    const [ax, ay] = offset(points[i]!, position);
    const [bx, by] = offset(points[i + 1]!, position);
    const dx = bx - ax;
    const dy = by - ay;
    // Where the segment enters and leaves the circle around the position.
    const a = dx * dx + dy * dy;
    const half = ax * dx + ay * dy;
    const disc = half * half - a * (ax * ax + ay * ay - ON_ROUTE_M * ON_ROUTE_M);
    if (a === 0 || disc < 0) continue;
    const t0 = Math.max(0, (-half - Math.sqrt(disc)) / a);
    const t1 = Math.min(1, (-half + Math.sqrt(disc)) / a);
    if (t0 > t1) continue;
    const fromM = cum[i]! + t0 * lengthM;
    const toM = cum[i]! + t1 * lengthM;
    const last = near[near.length - 1];
    if (last && fromM <= last.toM + 0.01) last.toM = toM;
    else near.push({ fromM, toM });
  }
  return near;
}

function pointAt({ points, cum }: MeasuredRoute, m: number): GeoPoint {
  let i = 0;
  while (i < points.length - 2 && cum[i + 1]! <= m) i++;
  const lengthM = cum[i + 1]! - cum[i]!;
  const t = lengthM > 0 ? Math.min(1, Math.max(0, (m - cum[i]!) / lengthM)) : 0;
  const a = points[i]!;
  const b = points[i + 1]!;
  return { latitude: a.latitude + t * (b.latitude - a.latitude), longitude: a.longitude + t * (b.longitude - a.longitude) };
}

/** Whether the road between two distances runs along the straight line between
 *  two positions: what a vehicle drives between two samples far apart. */
function runsAlong(route: MeasuredRoute, fromM: number, toM: number, a: GeoPoint, b: GeoPoint): boolean {
  const between = route.points.filter((_, i) => route.cum[i]! > fromM && route.cum[i]! < toM);
  return [pointAt(route, fromM), ...between, pointAt(route, toM)].every((p) => closestOnSegment(p, a, b).offM <= ON_ROUTE_M);
}

/** The run with one more position, or null when the position is not on it. */
function continueRun(route: MeasuredRoute, run: MatchedRun, near: Stretch[], position: GeoPoint): MatchedRun | null {
  const ahead = near.filter((s) => s.toM >= run.fromM);
  const first = ahead[0];
  if (!first) return null;
  if (first.fromM > run.toM && !runsAlong(route, run.toM, first.fromM, run.position, position)) return null;
  let toM = Math.max(run.toM, first.toM);
  for (const s of ahead) if (s.fromM <= toM) toM = Math.max(toM, s.toM);
  const drivenM = Math.min(first.fromM, toM - SURELY_DRIVEN_M);
  return { fromM: Math.max(run.fromM, drivenM), toM, position, startM: run.startM, confirmed: true };
}

/** From a place near the position, the route gets closer to it and then away:
 *  where it starts to get away is the place on this pass. */
function closestFrom({ points, cum }: MeasuredRoute, fromM: number, position: GeoPoint): number {
  for (let i = 0; i < points.length - 1; i++) {
    const lengthM = cum[i + 1]! - cum[i]!;
    if (lengthM === 0 || cum[i + 1]! <= fromM) continue;
    const { t } = closestOnSegment(position, points[i]!, points[i + 1]!, Math.max(0, (fromM - cum[i]!) / lengthM));
    if (t < 1) return cum[i]! + t * lengthM;
  }
  return cum[cum.length - 1]!;
}

/**
 * Where the vehicle is along the route after one more position sample. Pass the
 * result back as `previous` with the next sample on the same route; start
 * without it on another route. Null when there is no line to follow.
 *
 * Why the cut does not pass the vehicle while the GPS error is at most
 * ON_ROUTE_M: the vehicle's place is then always on a stretch near the position,
 * and it only moves forward. If no run started past the vehicle, the first
 * stretch near the position from the start of any run is not past it either, and
 * that is where every run goes on from. From there to the vehicle the cut stops
 * at the first place where the route gets away from the position.
 */
export function followRoute(
  route: readonly GeoPoint[] | null | undefined,
  position: GeoPoint | null | undefined,
  previous?: RouteProgress | null,
): RouteProgress | null {
  const measured = measureRoute(route);
  if (!measured) return null;
  // A route starts where the vehicle was.
  const runs = previous?.runs ?? [{ fromM: 0, toM: 0, position: measured.points[0]!, startM: 0, confirmed: true }];
  const near = isPoint(position) ? stretchesNear(measured, position) : [];
  if (!isPoint(position) || near.length === 0) return { cutM: previous?.cutM ?? 0, onRoute: false, runs };

  const at = (kept: MatchedRun[], run: MatchedRun): RouteProgress => ({
    cutM: closestFrom(measured, Math.max(run.fromM, near.find((s) => s.toM >= run.fromM)!.fromM), position),
    onRoute: true,
    // Once the place a run began at is surely driven, so is what came before.
    runs: run.fromM > run.startM ? [run] : [...kept, run],
  });

  // The earliest run the position fits: what came after it was a mistake.
  for (let i = 0; i < runs.length; i++) {
    const run = continueRun(measured, runs[i]!, near, position);
    if (run) return at(runs.slice(0, i), run);
  }
  // None: positions were lost, or this one is wrong. The first stretch near it
  // after the latest confirmed run that has one ahead; else (the vehicle turned
  // back), from the start of the route.
  const confirmed = runs.filter((run) => run.confirmed);
  for (let i = confirmed.length; i >= 0; i--) {
    const afterM = i > 0 ? confirmed[i - 1]!.fromM : 0;
    const first = near.find((s) => s.toM >= afterM);
    if (!first) continue;
    const fromM = Math.max(afterM, first.fromM);
    return at(confirmed.slice(0, i), { fromM, toM: first.toM, position, startM: fromM, confirmed: false });
  }
  return { cutM: previous?.cutM ?? 0, onRoute: false, runs };
}

/**
 * The route from the marker to the end, for a marker that glides to the place of
 * the last position in about a second: the line starts under it at every frame,
 * and never past the vehicle. One point is left once the vehicle is at the end.
 */
export function routeAheadOf(
  route: readonly GeoPoint[] | null | undefined,
  progress: RouteProgress | null | undefined,
  marker?: GeoPoint | null,
  markerTarget?: GeoPoint | null,
): GeoPoint[] | null {
  const measured = measureRoute(route);
  if (!measured) return null;
  const { points, cum } = measured;
  let cutM = Math.min(progress?.cutM ?? 0, cum[cum.length - 1]!);

  if (progress?.onRoute && isPoint(marker) && isPoint(markerTarget)) {
    // The road the marker still has to glide over, behind the vehicle.
    const fromM = Math.max(0, cutM - GLIDE_DETOUR * haversineDistance(marker, markerTarget));
    let best = { m: cutM, offM: Infinity };
    for (let i = 0; i < points.length - 1; i++) {
      const lengthM = cum[i + 1]! - cum[i]!;
      if (lengthM === 0 || cum[i + 1]! < fromM || cum[i]! > cutM) continue;
      const minT = Math.max(0, (fromM - cum[i]!) / lengthM);
      const maxT = Math.min(1, (cutM - cum[i]!) / lengthM);
      const { t, offM } = closestOnSegment(marker, points[i]!, points[i + 1]!, minT, maxT);
      if (offM <= best.offM) best = { m: cum[i]! + t * lengthM, offM };
    }
    cutM = best.m;
  }

  if (cutM >= cum[cum.length - 1]!) return [points[points.length - 1]!];
  return [pointAt(measured, cutM), ...points.filter((_, i) => cum[i]! > cutM)];
}
