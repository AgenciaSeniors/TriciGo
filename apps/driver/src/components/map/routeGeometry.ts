// ============================================================
// The route on the driver's map, measured (TG-8).
//
// The vehicle glides along the line and the part already driven is not drawn
// (decision T1). Both come from one number, the metres driven along the line, so
// the line always starts under the vehicle, also in the middle of a curve. Two
// separate measures (a straight glide between two GPS fixes and a trim worked out
// from the nearest vertex) left pieces of line behind at every corner.
// ============================================================

import { bearingBetween, haversineDistance, usablePosition, type GeoPoint } from '@tricigo/utils';

/** What a line on the map is for. It decides how it is drawn. */
export type RouteKind =
  /** The driver on the way to the pickup. */
  | 'approach'
  /** The ride, being driven. */
  | 'navigation'
  /** The ride that comes next, before the way to the pickup is known. Nobody drives it yet. */
  | 'preview'
  /** A finished ride, in its detail. */
  | 'detail';

export interface MeasuredRoute {
  kind: RouteKind;
  points: GeoPoint[];
  totalM: number;
  /** Metres from the start to each point. */
  atM: number[];
  /**
   * Share of the line, 0 to 1, at each point, the way Mapbox measures it for
   * `lineTrimOffset`: on the flat Mercator map, where a metre further north is longer.
   */
  shareAt: number[];
}

/** Whether the vehicle drives over this line: only then it snaps to it and wears it away. */
export function isDriven(kind: RouteKind): boolean {
  return kind === 'approach' || kind === 'navigation';
}

/** How far north a latitude is on the flat map, in radians, and back. */
export const mercatorY = (latitude: number) => Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
export const latitudeOf = (y: number) => (360 / Math.PI) * Math.atan(Math.exp(y)) - 90;

/** Null when there is no line to draw. What is not a place is left out: 0,0 is a fix without numbers. */
export function measureRoute(coordinates: readonly GeoPoint[] | null | undefined, kind: RouteKind): MeasuredRoute | null {
  const points = (coordinates ?? []).flatMap((point) => usablePosition(point?.latitude, point?.longitude) ?? []);
  if (points.length < 2) return null;
  const atM = [0];
  const flatAt = [0];
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const dx = ((b.longitude - a.longitude) * Math.PI) / 180;
    const dy = mercatorY(b.latitude) - mercatorY(a.latitude);
    atM.push(atM[i - 1]! + haversineDistance(a, b));
    flatAt.push(flatAt[i - 1]! + Math.hypot(dx, dy));
  }
  const totalM = atM[atM.length - 1]!;
  const flat = flatAt[flatAt.length - 1]!;
  if (!(totalM > 0) || !(flat > 0)) return null;
  return { kind, points, totalM, atM, shareAt: flatAt.map((value) => value / flat) };
}

/** The segment `alongM` metres from the start, and how far into it (0 to 1). */
function segmentAt(route: MeasuredRoute, alongM: number): { index: number; t: number } {
  const last = route.points.length - 2;
  if (!(alongM > 0)) return { index: 0, t: 0 };
  if (alongM >= route.totalM) return { index: last, t: 1 };
  let low = 0;
  let high = last;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (route.atM[middle]! <= alongM) low = middle;
    else high = middle - 1;
  }
  const length = route.atM[low + 1]! - route.atM[low]!;
  return { index: low, t: length > 0 ? (alongM - route.atM[low]!) / length : 0 };
}

/** The place `alongM` metres from the start. */
export function pointAlong(route: MeasuredRoute, alongM: number): GeoPoint {
  const { index, t } = segmentAt(route, alongM);
  const a = route.points[index]!;
  const b = route.points[index + 1]!;
  return {
    latitude: a.latitude + (b.latitude - a.latitude) * t,
    longitude: a.longitude + (b.longitude - a.longitude) * t,
  };
}

/** The share of the line already driven, for `lineTrimOffset: [0, share]`. */
export function shareAlong(route: MeasuredRoute, alongM: number): number {
  const { index, t } = segmentAt(route, alongM);
  const a = route.shareAt[index]!;
  return a + (route.shareAt[index + 1]! - a) * t;
}

/** Half the length of a car: the vehicle turns while it goes round a corner, not at its vertex. */
const TURN_HALF_M = 6;

/** Which way the line goes at `alongM`, looking a little behind and ahead. */
export function headingAlong(route: MeasuredRoute, alongM: number): number {
  const from = pointAlong(route, alongM - TURN_HALF_M);
  const to = pointAlong(route, alongM + TURN_HALF_M);
  // Out and back over the same street: behind and ahead are the same place at the turnaround.
  if (haversineDistance(from, to) < 1) {
    const { index } = segmentAt(route, alongM);
    return bearingBetween(route.points[index]!, route.points[index + 1]!);
  }
  return bearingBetween(from, to);
}

/** A line that ends this close to the dropoff goes there: roads and pins never match exactly. */
const ENDS_AT_M = 80;

/** What the line of a trip is for, or null when there is nothing left to draw. */
export function routeKindFor(
  status: string | null | undefined,
  coordinates: readonly GeoPoint[] | null | undefined,
  pickup: GeoPoint | null | undefined,
  dropoff: GeoPoint | null | undefined,
): RouteKind | null {
  if (!status) return 'detail';
  // At the destination every metre of the line is driven.
  if (status === 'arrived_at_destination' || status === 'completed') return null;
  if (status !== 'accepted' && status !== 'driver_en_route') return 'navigation';
  const start = coordinates?.[0];
  const end = coordinates?.[coordinates.length - 1];
  if (!start || !end) return 'approach';
  // Until the way to the pickup is known, and already at the pickup, the only line is the
  // ride's: it starts at the pickup and ends at the dropoff.
  const endsAtDropoff = !!dropoff && haversineDistance(end, dropoff) <= ENDS_AT_M;
  const startsAtPickup = !pickup || haversineDistance(start, pickup) < haversineDistance(end, pickup);
  return endsAtDropoff && startsAtPickup ? 'preview' : 'approach';
}
