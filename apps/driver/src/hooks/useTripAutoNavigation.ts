/**
 * useTripAutoNavigation — extracted from DriverTripView for PR-A.
 *
 * Encapsulates the side-effects that auto-drive the in-app turn-by-turn
 * navigation across a trip:
 *   1. Auto-start to the PICKUP when a ride is just accepted / driver_en_route.
 *   2. Auto-start the CONTINUOUS trip nav (dropoff, threading through the
 *      pending passenger stops) when the trip flips to in_progress.
 *   3. Re-thread the active trip nav whenever the pending-stop list changes
 *      (the passenger added a stop, or the driver departed one) — via
 *      inAppNav.updateNavWaypoints, WITHOUT restarting navigation.
 *
 *      Also while its first route is on its way (TG-89): that answer is for the old stops.
 *
 * Effects 1 & 2 are gated by:
 *   - Driver location available (no point trying to nav without GPS)
 *   - Navigation not already running / loading
 *   - A per-ride latch (autoStartedRef / autoRetargetedRef) so the effect
 *     doesn't re-fire on every render. The latches reset when activeTrip.id
 *     changes (a new ride should trigger a fresh auto-start).
 *
 * 0. (TG-78) A navigation that is not going where this step allows is stopped:
 *    the pickup while heading there, the destination from the pickup on, nothing
 *    at the destination (navigationLegFor). The pickup navigation used to run
 *    through the whole ride — it ends by itself only within 20 m of its route's
 *    end, and effect 2 starts only when nothing runs — so the banner guided to the
 *    pickup during the trip and, at the destination, rerouted back to it. The
 *    navigation's leg is compared too: a round trip's destination can be its pickup.
 *    A route still being asked for counts the same: on a slow line the pickup one was on
 *    its way when the trip began, and the destination one waited for it (cross-review).
 *
 * A navigation toward the allowed point that is already running when effect 1 or 2
 * would start one (the driver's «Guía») counts as that start: stopping it with
 * «Salir», or reaching its end, does not start another one.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { isSamePoint, navigationLegFor, type GeoPoint, type TripLeg } from '@tricigo/utils';

interface InAppNavigation {
  isNavigating: boolean;
  isLoading: boolean;
  /** The point the running navigation goes to (null when not navigating). */
  destination: GeoPoint | null;
  /** The leg the running navigation guides (null when not navigating). */
  leg: TripLeg | null;
  /** Where the route being loaded goes, and its leg (null when none is). */
  requested: { destination: GeoPoint; leg: TripLeg | null } | null;
  startNavigation: (
    target: GeoPoint,
    waypoints?: GeoPoint[],
    options?: { intro?: boolean; leg?: TripLeg | null },
  ) => void;
  updateNavWaypoints: (waypoints: GeoPoint[]) => void;
  stopNavigation: () => void;
}

interface UseTripAutoNavigationArgs {
  rideId: string | null | undefined;
  status: string | null | undefined;
  pickupLocation: GeoPoint | null;
  dropoffLocation: GeoPoint | null;
  /**
   * Pending passenger stops (not yet departed), in visit order. Threaded into
   * the trip-phase navigation so the voice guides driver → stops → dropoff.
   */
  pendingWaypoints: GeoPoint[];
  driverLocation: GeoPoint | null;
  inAppNav: InAppNavigation;
}

export function useTripAutoNavigation({
  rideId,
  status,
  pickupLocation,
  dropoffLocation,
  pendingWaypoints,
  driverLocation,
  inAppNav,
}: UseTripAutoNavigationArgs) {
  const autoStartedRef = useRef(false);
  const autoRetargetedRef = useRef(false);

  // Reset both latches when the active ride changes.
  useEffect(() => {
    autoStartedRef.current = false;
    autoRetargetedRef.current = false;
  }, [rideId]);

  // 0. Stop a navigation this step does not allow (see the header). Declared first so it
  // runs before the effects below in the same commit.
  const navLeg = navigationLegFor(status);
  const allowedTarget =
    navLeg === 'pickup' ? pickupLocation : navLeg === 'dropoff' ? dropoffLocation : null;
  const isAllowed = (leg: TripLeg | null, destination: GeoPoint | null) =>
    navLeg !== null && leg === navLeg && isSamePoint(destination, allowedTarget);
  const navGoesToAllowed = isAllowed(inAppNav.leg, inAppNav.destination);
  const { requested } = inAppNav;
  const requestIsStale = requested !== null && !isAllowed(requested.leg, requested.destination);
  useEffect(() => {
    if (!(inAppNav.isNavigating && !navGoesToAllowed) && !requestIsStale) return;
    inAppNav.stopNavigation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inAppNav.isNavigating, navGoesToAllowed, requestIsStale]);

  // Auto-start to pickup on accepted / driver_en_route.
  useEffect(() => {
    if (!rideId || !driverLocation) return;
    if (autoStartedRef.current) return;
    if (status !== 'accepted' && status !== 'driver_en_route') return;
    if (inAppNav.isNavigating || inAppNav.isLoading) {
      if (inAppNav.isNavigating && navGoesToAllowed) autoStartedRef.current = true;
      return;
    }

    if (pickupLocation) {
      autoStartedRef.current = true;
      inAppNav.startNavigation(pickupLocation, [], { leg: 'pickup' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, status, !!driverLocation, inAppNav.isNavigating, inAppNav.isLoading, navGoesToAllowed]);

  // Auto-start the CONTINUOUS trip nav when the trip begins: navigate to the
  // dropoff THROUGH the pending stops (one route, driver → stops → dropoff).
  // With no stops this is a plain single-destination nav (identical to before).
  useEffect(() => {
    if (!rideId || status !== 'in_progress' || !driverLocation) return;
    if (autoRetargetedRef.current) return;
    if (inAppNav.isNavigating || inAppNav.isLoading) {
      if (inAppNav.isNavigating && navGoesToAllowed) autoRetargetedRef.current = true;
      return;
    }

    if (dropoffLocation) {
      autoRetargetedRef.current = true;
      // Trip is starting (passenger aboard) → play the welcome message first.
      inAppNav.startNavigation(dropoffLocation, pendingWaypoints, { intro: true, leg: 'dropoff' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, !!driverLocation, inAppNav.isNavigating, inAppNav.isLoading, navGoesToAllowed]);

  // Re-thread the active trip nav when the pending-stop list changes (the
  // passenger added a stop, or the driver departed one). No-op (deduped inside
  // updateNavWaypoints) when the list is unchanged. Only the navigation to the
  // destination goes through the stops: a pickup navigation about to be stopped
  // by effect 0 is left alone. Also at the pickup: the «Guía» there already goes to the destination
  // (Codex on #2076, eighth round). In the layout phase, before the effects that speak or end the route
  // of the stops of before (Codex on #2076, seventh round).
  const pendingKey = pendingWaypoints.map((w) => `${w.latitude},${w.longitude}`).join('|');
  const navGoesToDropoff = navLeg === 'dropoff' && (navGoesToAllowed || (requested !== null && !requestIsStale));
  useLayoutEffect(() => {
    if (!navGoesToDropoff) return;
    inAppNav.updateNavWaypoints(pendingWaypoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, navGoesToDropoff]);
}
