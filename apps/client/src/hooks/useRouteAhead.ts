import { useEffect, useMemo, useRef } from 'react';
import { routeAheadOfMarker } from '@tricigo/utils';
import type { GeoPoint, RouteAheadProgress } from '@tricigo/utils';

/**
 * TG-69: the part of `route` still ahead of the vehicle, for the map to draw
 * instead of the whole route. Where to cut is `routeAheadOfMarker`'s
 * decision: the line starts under `marker` (where the map draws the vehicle,
 * gliding between samples), and the progress along the route follows
 * `vehicle` (the sample the marker glides to). This hook only remembers the
 * last cut on the same route (same array: a refetched route is a new array
 * and starts fresh, from where the vehicle is), so the line never moves back.
 *
 * With `enabled` false, or before there is a vehicle position, the route is
 * returned as it is. Returns null when there is no line to draw.
 */
export function useRouteAhead(
  route: GeoPoint[] | null | undefined,
  marker: GeoPoint | null | undefined,
  vehicle: GeoPoint | null | undefined,
  enabled: boolean,
): GeoPoint[] | null {
  // The last cut that reached the screen. Read during render, written after
  // commit, so a render React throws away never moves it.
  const committedRef = useRef<{ route: GeoPoint[]; progress: RouteAheadProgress } | null>(null);

  const markerLat = marker?.latitude;
  const markerLng = marker?.longitude;
  const vehicleLat = vehicle?.latitude;
  const vehicleLng = vehicle?.longitude;
  const ahead = useMemo(() => {
    if (!enabled || !route) return null;
    const last = committedRef.current;
    return routeAheadOfMarker(
      route,
      markerLat != null && markerLng != null ? { latitude: markerLat, longitude: markerLng } : null,
      vehicleLat != null && vehicleLng != null ? { latitude: vehicleLat, longitude: vehicleLng } : null,
      last && last.route === route ? last.progress : null,
    );
  }, [enabled, route, markerLat, markerLng, vehicleLat, vehicleLng]);

  useEffect(() => {
    committedRef.current =
      enabled && route && ahead
        ? {
            route,
            progress: {
              cutDistanceM: ahead.cutDistanceM,
              vehicleCutDistanceM: ahead.vehicleCutDistanceM,
              laterPass: ahead.laterPass,
              sample: ahead.sample,
            },
          }
        : null;
  }, [enabled, route, ahead]);

  if (!route || route.length < 2) return null;
  if (!enabled) return route;
  return ahead ? ahead.coordinates : null;
}
