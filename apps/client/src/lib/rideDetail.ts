import { haversineDistance } from '@tricigo/utils';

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

interface RideDurationFields {
  status: string;
  estimated_duration_s?: number | null;
  actual_duration_s?: number | null;
  pickup_at?: string | null;
  completed_at?: string | null;
}

/**
 * How long the ride took, in seconds, and whether that is the real time.
 *
 * A completed ride shows how long it really lasted (TG-82: "Tiempo estimado
 * 32 min" on a 15-minute ride): `actual_duration_s`, or else the time between
 * pickup and completion, both server timestamps. Any other ride, or a
 * completed one with neither, shows the estimate.
 */
export function rideDetailDuration(ride: RideDurationFields): { seconds: number; actual: boolean } | null {
  if (ride.status === 'completed') {
    if (typeof ride.actual_duration_s === 'number' && ride.actual_duration_s > 0) {
      return { seconds: ride.actual_duration_s, actual: true };
    }
    if (ride.pickup_at && ride.completed_at) {
      const ms = Date.parse(ride.completed_at) - Date.parse(ride.pickup_at);
      if (Number.isFinite(ms) && ms > 0) return { seconds: Math.round(ms / 1000), actual: true };
    }
  }
  if (typeof ride.estimated_duration_s === 'number' && ride.estimated_duration_s > 0) {
    return { seconds: ride.estimated_duration_s, actual: false };
  }
  return null;
}

/** Whole minutes for the detail, never 0 for a ride that took some seconds. */
export function durationMinutes(seconds: number): number {
  return Math.max(1, Math.round(seconds / 60));
}
