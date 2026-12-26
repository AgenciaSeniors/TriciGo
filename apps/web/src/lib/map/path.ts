// ============================================================
// A route as a path the vehicle moves along (TG-8).
//
// The part already driven is not drawn (T1), so the line on the map starts at
// the vehicle and shrinks as it moves. Pure geometry, in metres along the line.
// ============================================================

import {
  bearingBetween,
  haversineDistance,
  projectPointOnPolylineWithin,
  usablePosition,
  type GeoPoint,
} from '@tricigo/utils';

export interface RoutePath {
  points: GeoPoint[];
  /** Metres from the start at each point. */
  at: number[];
  lengthM: number;
}

/**
 * A GPS fix this near to the route is on it: the vehicle is drawn on the street
 * and turned with it, as in the apps (snapDriverToRoute).
 */
export const ON_ROUTE_M = 30;
/** Further than this from the route, the line is not tied to the vehicle. */
export const NEAR_ROUTE_M = 60;
/** How far back along the route a fix may be: GPS error, a vehicle that reverses. */
const BACK_M = 30;
/** The nose looks this far ahead, so a corner is a turn and not a jump. */
const LOOK_AHEAD_M = 8;

export function routePath(points: readonly GeoPoint[]): RoutePath | null {
  const kept: GeoPoint[] = [];
  const at: number[] = [];
  for (const { latitude, longitude } of points) {
    const point = usablePosition(latitude, longitude);
    if (!point) continue;
    const before = kept[kept.length - 1];
    const step = before ? haversineDistance(before, point) : 0;
    if (before && step === 0) continue;
    at.push(before ? at[at.length - 1]! + step : 0);
    kept.push(point);
  }
  return kept.length < 2 ? null : { points: kept, at, lengthM: at[at.length - 1]! };
}

/** The point at `m` metres from the start, and the segment it is on. */
function locate(path: RoutePath, m: number): { point: GeoPoint; segment: number } {
  const { points, at, lengthM } = path;
  if (!(m > 0)) return { point: points[0]!, segment: 0 };
  if (m >= lengthM) return { point: points[points.length - 1]!, segment: points.length - 2 };
  let low = 0;
  let high = points.length - 2;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (at[middle]! <= m) low = middle;
    else high = middle - 1;
  }
  const a = points[low]!;
  const b = points[low + 1]!;
  const part = (m - at[low]!) / (at[low + 1]! - at[low]!);
  return {
    segment: low,
    point: {
      latitude: a.latitude + (b.latitude - a.latitude) * part,
      longitude: a.longitude + (b.longitude - a.longitude) * part,
    },
  };
}

export function pointOnPath(path: RoutePath, m: number): GeoPoint {
  return locate(path, m).point;
}

/** Degrees from north, the way the route goes at `m`. */
export function bearingOnPath(path: RoutePath, m: number): number {
  const from = locate(path, Math.min(m, path.lengthM - LOOK_AHEAD_M));
  const to = locate(path, Math.min(m, path.lengthM - LOOK_AHEAD_M) + LOOK_AHEAD_M);
  return bearingBetween(from.point, to.point);
}

/** What is left of the route from `m` on. */
export function pathAhead(path: RoutePath, m: number): GeoPoint[] {
  const { point, segment } = locate(path, m);
  const ahead = path.points.slice(segment + 1);
  return m >= path.lengthM ? [point] : [point, ...ahead];
}

/**
 * Where a position falls on the route. `lastM` is where the vehicle was: a
 * route that uses the same street twice (out to a stop and back) has two points
 * at the same distance, and without it the line jumped to the other pass.
 */
export function placeOnPath(path: RoutePath, position: GeoPoint, lastM?: number | null): { alongM: number; offM: number } {
  const { projectedPoint, distanceAlongRouteM } = projectPointOnPolylineWithin(
    position,
    path.points,
    lastM == null ? {} : { fromM: Math.max(0, lastM - BACK_M), nearM: ON_ROUTE_M, lastM },
  );
  return { alongM: distanceAlongRouteM, offM: haversineDistance(position, projectedPoint) };
}

/** The route with its ends on the pins: the router stops at the nearest street. */
export function joinedTo(from: GeoPoint | null, points: readonly GeoPoint[], to: GeoPoint | null): GeoPoint[] {
  if (points.length === 0) return [];
  const same = (a: GeoPoint, b: GeoPoint | undefined) => !!b && haversineDistance(a, b) < 1;
  return [
    ...(from && !same(from, points[0]) ? [from] : []),
    ...points,
    ...(to && !same(to, points[points.length - 1]) ? [to] : []),
  ];
}
