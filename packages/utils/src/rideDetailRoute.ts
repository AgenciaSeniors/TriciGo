// The line the ride detail map draws, shared by the rider app and the web (TG-82, TG-18).

import { haversineDistance } from './geo';

export interface DetailPoint {
  latitude: number;
  longitude: number;
}

/** A trail point this close to the pickup or the dropoff counts as being there. */
export const TRAIL_ENDPOINT_RADIUS_M = 200;

/**
 * A point the map can draw. Rides without coordinates come back from
 * getRideWithDriver as 0,0 (pickup_lat ?? 0), so 0,0 counts as missing.
 */
export function isDrawablePoint(p: Partial<DetailPoint> | null | undefined): p is DetailPoint {
  if (!p) return false;
  const { latitude, longitude } = p;
  if (typeof latitude !== 'number' || typeof longitude !== 'number') return false;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return false;
  return !(latitude === 0 && longitude === 0);
}

/**
 * The line the ride detail map draws (TG-82).
 *
 * The GPS trail starts when the driver accepts, so it also holds the drive to
 * the pickup. It is cut from the first point near the pickup to the last one
 * near the dropoff (by distance, not by time: `recorded_at` is the phone's
 * clock). The pickup and the dropoff are added at both ends, so the camera fits
 * the whole trip and the line meets both pins.
 *
 * Every point it returns is finite: an undefined coordinate in a LineString is
 * what made Mapbox's RNMBXShapeSource fail, and the map fell back to its
 * default centre.
 *
 * Returns null without a usable trail (the map then fits the two pins) or
 * when there are not two points to draw.
 */
export function buildRideDetailRoute(
  pickup: Partial<DetailPoint> | null | undefined,
  dropoff: Partial<DetailPoint> | null | undefined,
  trail: ReadonlyArray<Partial<DetailPoint> | null | undefined> | null | undefined,
): DetailPoint[] | null {
  const start = isDrawablePoint(pickup) ? { latitude: pickup.latitude, longitude: pickup.longitude } : null;
  const end = isDrawablePoint(dropoff) ? { latitude: dropoff.latitude, longitude: dropoff.longitude } : null;
  let points: DetailPoint[] = (trail ?? [])
    .filter(isDrawablePoint)
    .map((p) => ({ latitude: p.latitude, longitude: p.longitude }));

  // No trail to draw: the map shows the two pins and fits them by itself.
  if (points.length === 0) return null;

  const from = start ? points.findIndex((p) => haversineDistance(p, start) <= TRAIL_ENDPOINT_RADIUS_M) : -1;
  let to = -1;
  if (end) {
    for (let i = points.length - 1; i >= 0; i--) {
      if (haversineDistance(points[i]!, end) <= TRAIL_ENDPOINT_RADIUS_M) { to = i; break; }
    }
  }
  const first = from >= 0 ? from : 0;
  const last = to >= 0 ? to : points.length - 1;
  if (first <= last) points = points.slice(first, last + 1);

  const route = [...(start ? [start] : []), ...points, ...(end ? [end] : [])];
  return route.length >= 2 ? route : null;
}
