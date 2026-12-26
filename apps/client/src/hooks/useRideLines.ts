// ============================================================
// The lines of the ride in course: the driver's way to the pickup, and the trip. One place for
// the phone and for the app's build for the web, which kept the route of the booking, without
// stops, for the whole ride (TG-8).
// ============================================================

import { useMemo } from 'react';
import { pickTripRoute, sameStops, type GeoPoint, type TripRoute } from '@tricigo/utils';
import { useDriverToPickupRoute, useLiveDriverRoute } from '@/hooks/useDriverToPickupRoute';
import { useRoutePolyline } from '@/hooks/useRoutePolyline';

interface RideLinesInput {
  pickup: GeoPoint | null;
  dropoff: GeoPoint | null;
  status: string | null;
  driver: GeoPoint | null;
  /** Every stop of the trip, and the ones the driver has not reached. */
  stops: GeoPoint[];
  pendingStops: GeoPoint[];
  /** The ride's: some vehicles may not use all of the car's route (TG-89). */
  service: string | null | undefined;
}

export function useRideLines({ pickup, dropoff, status, driver, stops, pendingStops, service }: RideLinesInput) {
  // Pickup → stops → dropoff. Asked again when a stop is added.
  const plan = useRoutePolyline(pickup, dropoff, stops, service);

  /**
   * BUG-279 — live driver→dropoff polyline that follows the driver's
   * actual path during the trip. Replaces the static pickup→dropoff
   * polyline once the trip starts (`in_progress` / `arrived_at_destination`).
   *
   * Why this hook exists:
   *   - useRoutePolyline returns a STATIC route from pickup to dropoff.
   *     It never updates while the driver moves — if the driver takes a
   *     parallel street or a shortcut, the line stays glued to the
   *     original path while the marker drifts off it. User reported:
   *     "si el driver cambia la ruta, el client no actualiza la nueva
   *     ruta del driver, es como si mantuviese su ruta fija".
   *   - useLiveDriverRoute (new in BUG-279) refetches OSRM whenever the
   *     driver deviates >50m from the polyline, so the line tracks the
   *     real path.
   *
   * UX choice (Option A): during in_progress we REPLACE the static line
   * with the live driver→dropoff line. We do not show both — keeps the
   * map clean and matches Uber/Lyft behavior. If we ever want to show
   * the "originally planned" route faded behind, swap to Option B.
   *
   * Add-stop: the pending stops are passed so the live route threads
   * driver → pending stops → dropoff. Without this it pointed straight at
   * the dropoff and a newly added stop never appeared on the map.
   */
  const travelling = status === 'in_progress' || status === 'arrived_at_destination';
  const live = useLiveDriverRoute(driver, dropoff, travelling, pendingStops, service);

  // The polyline we hand to the map: live during the trip, static otherwise.
  // Each route knows the stops it was asked for. While the live one still skips
  // a stop just added, the planned route through it is drawn and measured.
  const planned = useMemo<TripRoute | null>(
    () => (plan.coordinates ? { coordinates: plan.coordinates, stops: plan.stops } : null),
    [plan.coordinates, plan.stops],
  );
  const trip = travelling ? pickTripRoute(live, planned, stops, pendingStops) : planned;

  const approach = useDriverToPickupRoute(driver, pickup, status, service);
  // A length planned through other stops is another trip's.
  return { trip, approach, plannedDistanceM: sameStops(plan.stops, stops) ? plan.distanceM : null, goesAround: plan.goesAround };
}
