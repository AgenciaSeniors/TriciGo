import { fetchMultiStopRoute, fetchRoute, haversineDistance } from '@tricigo/utils';
import type { GeoPoint, RouteResult } from '@tricigo/utils';

/**
 * The ride's stops still ahead of the driver count in the minutes and the
 * distance to the dropoff (TG-87). Measured straight to the dropoff, a 5.5 km
 * trip through a stop said "4.4 km" and its direct minutes.
 */

/** A stable key for a list of stops, to tell when it changed. */
export function stopsKey(stops: ReadonlyArray<GeoPoint> | null | undefined): string {
  return (stops ?? []).map((s) => `${s.latitude},${s.longitude}`).join('|');
}

/** The road route from `from` through `stops`, in order, to `to`. */
export function fetchRouteViaStops(
  from: GeoPoint,
  stops: ReadonlyArray<GeoPoint> | null | undefined,
  to: GeoPoint,
): Promise<RouteResult | null> {
  const origin = { lat: from.latitude, lng: from.longitude };
  const target = { lat: to.latitude, lng: to.longitude };
  if (!stops || stops.length === 0) return fetchRoute(origin, target);
  return fetchMultiStopRoute([
    origin,
    ...stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
    target,
  ]);
}

/** Straight-line meters from `from` through `stops`, in order, to `to`. */
export function straightLineViaStopsM(
  from: GeoPoint,
  stops: ReadonlyArray<GeoPoint> | null | undefined,
  to: GeoPoint,
): number {
  const points = [from, ...(stops ?? []), to];
  let meters = 0;
  for (let i = 0; i < points.length - 1; i++) meters += haversineDistance(points[i]!, points[i + 1]!);
  return meters;
}

/**
 * The stops a Mapbox ETA goes through for a ride status: the stops still
 * ahead while the trip is in progress, none otherwise (the way to the pickup,
 * or a driver already waiting somewhere), as useETA counts them.
 */
export function etaViaStops(
  status: string | null | undefined,
  pendingStops: ReadonlyArray<GeoPoint> | null | undefined,
): Array<{ lat: number; lng: number }> {
  if (status !== 'in_progress') return [];
  return (pendingStops ?? []).map((s) => ({ lat: s.latitude, lng: s.longitude }));
}
