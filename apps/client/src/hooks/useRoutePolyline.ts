import { useEffect, useState } from 'react';
import { fetchRoute, fetchMultiStopRoute, plausibleRoute } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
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
}

const NO_ROUTE: RoutePolylineResult = { coordinates: null, distanceM: null, durationS: null, stops: [] };

/**
 * Hook that fetches an OSRM route polyline between pickup and dropoff,
 * optionally passing through intermediate waypoints.
 * Returns coordinates + distance + duration from the route result.
 *
 * A route that could not be read is asked again until it answers (askUntilAnswered): it was asked
 * for once, and a cut of the signal left the booking, the search and the ride without their line.
 * The route of other ends is nobody's: it is never returned for these ones (TG-8).
 */
export function useRoutePolyline(
  pickup: GeoPoint | null | undefined,
  dropoff: GeoPoint | null | undefined,
  waypoints?: GeoPoint[],
): RoutePolylineResult {
  const [answer, setAnswer] = useState<{ ends: string; route: RoutePolylineResult } | null>(null);
  const ends = pickup && dropoff ? `${pickup.latitude},${pickup.longitude}|${dropoff.latitude},${dropoff.longitude}` : null;

  useEffect(() => {
    if (!pickup || !dropoff || ends === null) return;
    const stops = waypoints ?? [];
    const points = [pickup, ...stops, dropoff];
    const asked = points.map((p) => ({ lat: p.latitude, lng: p.longitude }));
    return askUntilAnswered(
      () => (stops.length > 0 ? fetchMultiStopRoute(asked) : fetchRoute(asked[0]!, asked[1]!)),
      (result) => {
        // TG-106: the same rule as the fare (rideService.getLocalFareEstimate):
        // a route shorter than the straight line through its points is lifted,
        // so the sheet never reads "0.0 km" next to the quote's distance.
        const shown = plausibleRoute(result, points);
        setAnswer({
          ends,
          route: {
            coordinates: result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng })),
            distanceM: shown.distance_m,
            durationS: shown.duration_s,
            stops,
          },
        });
      },
      // The route through the stops of before is not drawn as if it were the one of these.
      () => setAnswer(null),
    );
  // BUG-071: Memoize waypoints by value (JSON.stringify) to prevent recalculation on reference changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ends, JSON.stringify(waypoints)]);

  return answer !== null && answer.ends === ends ? answer.route : NO_ROUTE;
}
