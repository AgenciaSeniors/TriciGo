import { useEffect, useMemo, useRef } from 'react';
import { followRoute, routeAheadOf } from '@tricigo/utils';
import type { GeoPoint, RouteProgress } from '@tricigo/utils';

/**
 * TG-69: the part of `route` still ahead of the vehicle, for the map to draw
 * instead of the whole route. `followRoute` finds where the vehicle is from its
 * position samples as they came (`position`, before the map moves them onto the
 * nearest road); `routeAheadOf` starts the line under the `marker`, which glides
 * to `markerTarget`. This hook only carries the progress from one sample to the
 * next on the same route (same array: a refetched route starts fresh).
 *
 * With `enabled` false, or before there is a vehicle position, the route is
 * returned as it is. Returns null when there is no line to draw.
 */
export function useRouteAhead(
  route: GeoPoint[] | null | undefined,
  position: GeoPoint | null | undefined,
  marker: GeoPoint | null | undefined,
  markerTarget: GeoPoint | null | undefined,
  enabled: boolean,
): GeoPoint[] | null {
  // What the last sample that reached the screen left. Read during render,
  // written after commit, so a render React throws away never counts.
  const committedRef = useRef<{ route: GeoPoint[]; progress: RouteProgress } | null>(null);

  const lat = position?.latitude;
  const lng = position?.longitude;
  const progress = useMemo(() => {
    if (!enabled || !route) return null;
    const last = committedRef.current?.route === route ? committedRef.current.progress : null;
    return followRoute(route, lat != null && lng != null ? { latitude: lat, longitude: lng } : null, last);
  }, [enabled, route, lat, lng]);

  useEffect(() => {
    committedRef.current = route && progress ? { route, progress } : null;
  }, [route, progress]);

  const markerLat = marker?.latitude;
  const markerLng = marker?.longitude;
  const targetLat = markerTarget?.latitude;
  const targetLng = markerTarget?.longitude;
  return useMemo(() => {
    if (!route || route.length < 2) return null;
    if (!enabled) return route;
    return routeAheadOf(
      route,
      progress,
      markerLat != null && markerLng != null ? { latitude: markerLat, longitude: markerLng } : null,
      targetLat != null && targetLng != null ? { latitude: targetLat, longitude: targetLng } : null,
    );
  }, [route, enabled, progress, markerLat, markerLng, targetLat, targetLng]);
}
