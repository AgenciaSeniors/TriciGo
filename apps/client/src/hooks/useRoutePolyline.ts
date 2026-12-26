import { useEffect, useMemo, useRef, useState } from 'react';
import { fetchCarRoute, routeForVehicle, routeOfQuote } from '@tricigo/api';
import { plausibleRoute, routeVehicle } from '@tricigo/utils';
import type { GeoPoint, RouteResult } from '@tricigo/utils';
import type { FareEstimate } from '@tricigo/types';
import { askUntilAnswered } from '@/lib/askUntilAnswered';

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

const NO_ROUTE: RoutePolylineResult = { coordinates: null, distanceM: null, durationS: null, stops: [], goesAround: false };

/**
 * Hook that fetches an OSRM route polyline between pickup and dropoff,
 * optionally passing through intermediate waypoints.
 * Returns coordinates + distance + duration from the route result.
 *
 * A route that could not be read is asked again until it answers (askUntilAnswered): it was asked
 * for once, and a cut of the signal left the booking, the search and the ride without their line.
 * The route of other ends is nobody's: it is never returned for these ones (TG-8).
 *
 * `service` is the ride's: some vehicles may not use all of the car's route (TG-89). Another vehicle on
 * the same trip starts from the car's route it already has, and keeps the line it had until its own comes.
 *
 * `quote` is the price on screen, in a booking: its route is the one returned (routeOfQuote).
 */
export function useRoutePolyline(
  pickup: GeoPoint | null | undefined,
  dropoff: GeoPoint | null | undefined,
  waypoints?: GeoPoint[],
  service?: string | null,
  quote?: Pick<FareEstimate, 'quoted_route'> | null,
): RoutePolylineResult {
  const [answer, setAnswer] = useState<{ ends: string; trip: string; points: GeoPoint[]; own: RouteResult; car: RouteResult | null } | null>(null);
  /** The car's route of a trip, for another vehicle. */
  const carRoute = useRef<{ trip: string; came: boolean; route: Promise<RouteResult | null> } | null>(null);
  const vehicle = routeVehicle(service);
  // BUG-071: the points by value, so a new reference to the same ones asks for nothing.
  const trip = JSON.stringify([pickup, ...(waypoints ?? []), dropoff].map((p) => p && [p.latitude, p.longitude]));
  const ends = pickup && dropoff ? `${pickup.latitude},${pickup.longitude}|${dropoff.latitude},${dropoff.longitude}` : null;

  useEffect(() => {
    if (!pickup || !dropoff || ends === null) return;
    const stops = waypoints ?? [];
    const points = [pickup, ...stops, dropoff];
    const asked = points.map((p) => ({ lat: p.latitude, lng: p.longitude }));
    let first = true;
    let car: RouteResult | null = null;
    return askUntilAnswered(
      async () => {
        // One that came is good for every vehicle. The first ask also shares one that is on its way; a
        // later one does not: it may be the request of before the cut, which never ends.
        const known = carRoute.current?.trip === trip && carRoute.current;
        const mine = known && (first || known.came) ? known : { trip, came: false, route: fetchCarRoute(asked).catch(() => null) };
        first = false;
        carRoute.current = mine;
        const base = await mine.route;
        mine.came = base !== null;
        car = base;
        if (!base && carRoute.current === mine) carRoute.current = null;
        return routeForVehicle(base, asked, service);
      },
      (own) => setAnswer({ ends, trip, points, own, car }),
      // The route through the stops of before is not drawn as if it were the one of these.
      () => setAnswer(null),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ends, trip, vehicle]);

  return useMemo(() => {
    const mine = answer?.ends === ends ? answer : null;
    const points = [pickup, ...(waypoints ?? []), dropoff];
    if (ends === null) return NO_ROUTE;
    const route = routeOfQuote(quote, (points as GeoPoint[]).map((p) => ({ lat: p.latitude, lng: p.longitude })), mine?.own ?? null, mine?.car ?? null);
    if (!route) return NO_ROUTE;
    const quoted = route !== mine?.own && route !== mine?.car;
    const through = quoted ? (points as GeoPoint[]) : mine!.points;
    // TG-106: the same rule as the fare (rideService.getLocalFareEstimate):
    // a route shorter than the straight line through its points is lifted,
    // so the sheet never reads "0.0 km" next to the quote's distance.
    const shown = plausibleRoute(route, through);
    return {
      coordinates: route.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng })),
      distanceM: shown.distance_m,
      durationS: shown.duration_s,
      stops: through.slice(1, -1),
      // The line of other stops says nothing of whether this trip goes round.
      goesAround: quoted || (mine!.trip === trip && route.vehicle_route?.status === 'avoided'),
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, ends, trip, quote]);
}
