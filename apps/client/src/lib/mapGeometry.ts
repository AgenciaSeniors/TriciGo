// ============================================================
// Where a point of the map lands on the screen (TG-8).
//
// The rider's maps are flat and north-up, so a camera is a centre and a zoom,
// and everything the app decides about a map (what fits in it, which marker
// would cover which) is plain Web Mercator arithmetic, in points. Both SDKs and
// mapbox-gl measure zoom the same way: the world is 512 points wide at zoom 0.
// ============================================================

import type { GeoPoint } from '@tricigo/utils';

/** Points on the screen: x to the right, y down. */
export interface ScreenPoint {
  x: number;
  y: number;
}

export interface ScreenRect extends ScreenPoint {
  width: number;
  height: number;
}

const WORLD_PT = 512;
/** Mercator goes to infinity at the poles; Mapbox stops at the same latitude. */
const MAX_LATITUDE = 85.051129;

export function isFinitePoint(p: GeoPoint | null | undefined): p is GeoPoint {
  return !!p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude);
}

/** The point on the whole world drawn at `zoom`. */
export function toWorld(point: GeoPoint, zoom: number): ScreenPoint {
  const size = WORLD_PT * 2 ** zoom;
  const latitude = Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, point.latitude));
  const sin = Math.sin((latitude * Math.PI) / 180);
  return {
    x: ((point.longitude + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

/** The other way round. */
export function fromWorld(world: ScreenPoint, zoom: number): GeoPoint {
  const size = WORLD_PT * 2 ** zoom;
  const n = Math.PI * (1 - (2 * world.y) / size);
  return {
    latitude: (Math.atan(Math.sinh(n)) * 180) / Math.PI,
    longitude: (world.x / size) * 360 - 180,
  };
}

/** From `from` to `to` on the screen. */
export function screenOffset(from: GeoPoint, to: GeoPoint, zoom: number): ScreenPoint {
  const a = toWorld(from, zoom);
  const b = toWorld(to, zoom);
  return { x: b.x - a.x, y: b.y - a.y };
}
