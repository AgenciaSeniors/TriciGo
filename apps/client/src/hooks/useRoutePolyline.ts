import { useEffect, useState, useRef, useMemo } from 'react';
import { fetchCarRoute, routeForVehicle } from '@tricigo/api';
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
  /** The trip whose route goes round; another trip is not until its own route says so. */
  const [aroundTrip, setAroundTrip] = useState<string | null>(null);
  const trip = JSON.stringify([pickup, ...(waypoints ?? []), dropoff].map((p) => p && [p.latitude, p.longitude]));
  const goesAround = aroundTrip === trip;
  const drawnTripRef = useRef<string | null>(null);
  /** The car's route of this trip: another vehicle starts from it instead of asking again. */
  const carRouteRef = useRef<{ trip: string; route: Promise<RouteResult | null> } | null>(null);
  const cacheKeyRef = useRef<string>('');

  useEffect(() => {
    if (!pickup || !dropoff) {
      setCoordinates(null);
      setDistanceM(null);
      setDurationS(null);
      setStops(NO_STOPS);
      setAroundTrip(null);
      drawnTripRef.current = null;
      cacheKeyRef.current = '';
      return;
    }

    const key = `${trip}-${vehicle}`;
    if (key === cacheKeyRef.current) return;

    let cancelled = false;

    (async () => {
      const points = [pickup, ...(waypoints ?? []), dropoff].map((p) => ({ lat: p.latitude, lng: p.longitude }));
      const asked = carRouteRef.current?.trip === trip ? carRouteRef.current : { trip, route: fetchCarRoute(points).catch(() => null) };
      carRouteRef.current = asked;
      const carRoute = await asked.route;
      if (!carRoute && carRouteRef.current === asked) carRouteRef.current = null; // a failure is asked again
      if (cancelled) return;
      const result = await routeForVehicle(carRoute, points, service);

      if (cancelled) return;

      if (result) {
        cacheKeyRef.current = key;
        drawnTripRef.current = trip;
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
        setAroundTrip(result.vehicle_route?.status === 'avoided' ? trip : null);
      } else if (drawnTripRef.current !== trip) {
        // Another vehicle on the same trip keeps the line it had.
        setCoordinates(null);
        setDistanceM(null);
        setDurationS(null);
        setStops(NO_STOPS);
        setAroundTrip(null);
      }
    })();

    return () => {
      cancelled = true;
    };
  // BUG-071: the points by value (`trip`), so a new reference to the same ones asks for nothing
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip, vehicle]);

  return useMemo(() => ({ coordinates, distanceM, durationS, stops, goesAround }), [coordinates, distanceM, durationS, stops, goesAround]);
}
