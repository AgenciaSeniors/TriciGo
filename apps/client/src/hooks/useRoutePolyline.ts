import { useEffect, useState, useRef, useMemo } from 'react';
import { fetchVehicleRoute } from '@tricigo/api';
import { plausibleRoute, routeVehicle } from '@tricigo/utils';
import type { GeoPoint, RouteResult } from '@tricigo/utils';

export interface RoutePolylineResult {
  coordinates: GeoPoint[] | null;
  distanceM: number | null;
  durationS: number | null;
  /**
   * The stops this route was asked to go through. While a new stop list is
   * being routed the previous route is still here, with its own stops.
   */
  stops: GeoPoint[];
  /** The route leaves out a stretch its vehicle may not use (TG-89): it can go far from both ends. */
  goesAround: boolean;
}

const NO_STOPS: GeoPoint[] = [];

/**
 * Hook that fetches an OSRM route polyline between pickup and dropoff,
 * optionally passing through intermediate waypoints.
 * Returns coordinates + distance + duration from the route result.
 * `service` is the ride's: some vehicles may not use all of the car's route (TG-89).
 */
export function useRoutePolyline(
  pickup: GeoPoint | null | undefined,
  dropoff: GeoPoint | null | undefined,
  waypoints?: GeoPoint[],
  service?: string | null,
): RoutePolylineResult {
  const vehicle = routeVehicle(service);
  const [coordinates, setCoordinates] = useState<GeoPoint[] | null>(null);
  const [distanceM, setDistanceM] = useState<number | null>(null);
  const [durationS, setDurationS] = useState<number | null>(null);
  const [stops, setStops] = useState<GeoPoint[]>(NO_STOPS);
  const [goesAround, setGoesAround] = useState(false);
  const cacheKeyRef = useRef<string>('');

  useEffect(() => {
    if (!pickup || !dropoff) {
      setCoordinates(null);
      setDistanceM(null);
      setDurationS(null);
      setStops(NO_STOPS);
      setGoesAround(false);
      cacheKeyRef.current = '';
      return;
    }

    const wpKey = waypoints?.map(w => `${w.latitude},${w.longitude}`).join('|') ?? '';
    const key = `${pickup.latitude},${pickup.longitude}-${wpKey}-${dropoff.latitude},${dropoff.longitude}-${vehicle}`;
    if (key === cacheKeyRef.current) return;

    let cancelled = false;

    (async () => {
      const result: RouteResult | null = await fetchVehicleRoute(
        [pickup, ...(waypoints ?? []), dropoff].map((p) => ({ lat: p.latitude, lng: p.longitude })),
        service,
      );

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
        setGoesAround(result.vehicle_route?.status === 'avoided');
      } else {
        setCoordinates(null);
        setDistanceM(null);
        setDurationS(null);
        setStops(NO_STOPS);
        setGoesAround(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  // BUG-071: Memoize waypoints by value (JSON.stringify) to prevent recalculation on reference changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup?.latitude, pickup?.longitude, dropoff?.latitude, dropoff?.longitude, JSON.stringify(waypoints), vehicle]);

  return useMemo(() => ({ coordinates, distanceM, durationS, stops, goesAround }), [coordinates, distanceM, durationS, stops, goesAround]);
}
