import { useEffect, useState, useRef, useMemo } from 'react';
import { fetchRoute, fetchMultiStopRoute, plausibleRoute } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

export interface RoutePolylineResult {
  coordinates: GeoPoint[] | null;
  distanceM: number | null;
  durationS: number | null;
  /**
   * The stops this route was asked to go through. While a new stop list is
   * being routed the previous route is still here, with its own stops.
   */
  stops: GeoPoint[];
}

const NO_STOPS: GeoPoint[] = [];

/**
 * Hook that fetches an OSRM route polyline between pickup and dropoff,
 * optionally passing through intermediate waypoints.
 * Returns coordinates + distance + duration from the route result.
 */
export function useRoutePolyline(
  pickup: GeoPoint | null | undefined,
  dropoff: GeoPoint | null | undefined,
  waypoints?: GeoPoint[],
): RoutePolylineResult {
  const [coordinates, setCoordinates] = useState<GeoPoint[] | null>(null);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [durationS, setDurationS] = useState<number | null>(null);
  const [stops, setStops] = useState<GeoPoint[]>(NO_STOPS);
  const cacheKeyRef = useRef<string>('');

  useEffect(() => {
    if (!pickup || !dropoff) {
      setCoordinates(null);
      setDistanceM(null);
      setDurationS(null);
      setStops(NO_STOPS);
      cacheKeyRef.current = '';
      return;
    }

    const wpKey = waypoints?.map(w => `${w.latitude},${w.longitude}`).join('|') ?? '';
    const key = `${pickup.latitude},${pickup.longitude}-${wpKey}-${dropoff.latitude},${dropoff.longitude}`;
    if (key === cacheKeyRef.current) return;

    let cancelled = false;

    (async () => {
      let result: { coordinates: [number, number][]; distance_m: number; duration_s: number } | null = null;

      if (waypoints && waypoints.length > 0) {
        const points = [
          { lat: pickup.latitude, lng: pickup.longitude },
          ...waypoints.map(w => ({ lat: w.latitude, lng: w.longitude })),
          { lat: dropoff.latitude, lng: dropoff.longitude },
        ];
        result = await fetchMultiStopRoute(points);
      } else {
        result = await fetchRoute(
          { lat: pickup.latitude, lng: pickup.longitude },
          { lat: dropoff.latitude, lng: dropoff.longitude },
        );
      }

      if (cancelled) return;

      if (result) {
        cacheKeyRef.current = key;
        setCoordinates(
          result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng })),
        );
        // TG-106: the same rule as the fare (rideService.getLocalFareEstimate):
        // a route shorter than the straight line through its points is lifted,
        // so the sheet never reads "0.0 km" next to the quote's distance.
        const shown = plausibleRoute(result, [pickup, ...(waypoints ?? []), dropoff]);
        setDistanceM(shown.distance_m);
        setDurationS(shown.duration_s);
        setStops(waypoints ?? NO_STOPS);
      } else {
        setCoordinates(null);
        setDistanceM(null);
        setDurationS(null);
        setStops(NO_STOPS);
      }
    })();

    return () => {
      cancelled = true;
    };
  // BUG-071: Memoize waypoints by value (JSON.stringify) to prevent recalculation on reference changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude, JSON.stringify(waypoints)]);

  return useMemo(() => ({ coordinates, distanceM, durationS, stops }), [coordinates, distanceM, durationS, stops]);
}
