import { useEffect, useMemo, useRef } from 'react';
import { routeAheadOf } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

/**
 * TG-69: the part of `route` still ahead of the vehicle, for the map to draw
 * instead of the whole route. Where to cut is `routeAheadOf`'s decision; this
 * hook only remembers the last cut on the same route (same array: a refetched
 * route is a new array and starts fresh), so the line never moves back.
 *
 * With `enabled` false, or before there is a vehicle position, the route is
 * returned as it is. Returns null when there is no line to draw.
 */
export function useRouteAhead(
  route: GeoPoint[] | null | undefined,
  position: GeoPoint | null | undefined,
  enabled: boolean,
): GeoPoint[] | null {
  // The last cut that reached the screen. Read during render, written after
  // commit, so a render React throws away never moves it.
  const committedRef = useRef<{ route: GeoPoint[]; cutM: number } | null>(null);

  const lat = position?.latitude;
  const lng = position?.longitude;
  const ahead = useMemo(() => {
    if (!enabled || !route) return null;
    const last = committedRef.current;
    return routeAheadOf(
      route,
      lat != null && lng != null ? { latitude: lat, longitude: lng } : null,
      { fromDistanceM: last && last.route === route ? last.cutM : null },
    );
  }, [enabled, route, lat, lng]);

  useEffect(() => {
    committedRef.current = enabled && route && ahead ? { route, cutM: ahead.cutDistanceM } : null;
  }, [enabled, route, ahead]);

  if (!route || route.length < 2) return null;
  if (!enabled) return route;
  return ahead ? ahead.coordinates : null;
}
