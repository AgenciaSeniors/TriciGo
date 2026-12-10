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
 *   4. TG-108: stop a navigation that does not guide to this step's target. It
 *      used to outlive its leg: the pickup route stayed on the banner at the
 *      pickup and through the whole trip (the in_progress auto-start skipped
 *      because a navigation was "already running"), and kept guiding at the
 *      destination. Stopping it lets effect 2 start the trip navigation.
 *
 * Effects 1 & 2 are gated by:
 *   - Driver location available (no point trying to nav without GPS)
 *   - Navigation not already running / loading
 *   - A per-ride latch (autoStartedRef / autoRetargetedRef) so the effect
 *     doesn't re-fire on every render. The latches reset when activeTrip.id
 *     changes (a new ride should trigger a fresh auto-start).
 */
import { useEffect, useRef } from 'react';
import type { GeoPoint } from '@tricigo/utils';
import { navTargetFor, samePoint } from '@/utils/tripLeg';

interface InAppNavigation {
  isNavigating: boolean;
  isLoading: boolean;
  startNavigation: (target: GeoPoint, waypoints?: GeoPoint[], options?: { intro?: boolean }) => void;
  updateNavWaypoints: (waypoints: GeoPoint[]) => void;
  /** Where the running navigation guides to (TG-108). */
  destination: GeoPoint | null;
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

  // TG-108: a navigation that guides somewhere this step does not go is stopped: the pickup route
  // once the driver is at the pickup or on the trip, anything at the destination.
  const allowedLeg = navTargetFor(status);
  const allowedPoint = allowedLeg === 'pickup' ? pickupLocation : allowedLeg === 'dropoff' ? dropoffLocation : null;
  const destKey = inAppNav.destination ? `${inAppNav.destination.latitude},${inAppNav.destination.longitude}` : '';
  const allowedKey = allowedPoint ? `${allowedPoint.latitude},${allowedPoint.longitude}` : '';
  useEffect(() => {
    if (!rideId || !inAppNav.isNavigating) return;
    if (allowedPoint && samePoint(inAppNav.destination, allowedPoint)) return;
    inAppNav.stopNavigation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, status, inAppNav.isNavigating, destKey, allowedKey]);

  // Reset both latches when the active ride changes.
  useEffect(() => {
    autoStartedRef.current = false;
    autoRetargetedRef.current = false;
  }, [rideId]);

  // Auto-start to pickup on accepted / driver_en_route.
  useEffect(() => {
    if (!rideId || !driverLocation) return;
    if (inAppNav.isNavigating || inAppNav.isLoading) return;
    if (autoStartedRef.current) return;

    if ((status === 'accepted' || status === 'driver_en_route') && pickupLocation) {
      autoStartedRef.current = true;
      inAppNav.startNavigation(pickupLocation);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rideId, status, !!driverLocation, inAppNav.isNavigating, inAppNav.isLoading]);

  // Auto-start the CONTINUOUS trip nav when the trip begins: navigate to the
  // dropoff THROUGH the pending stops (one route, driver → stops → dropoff).
  // With no stops this is a plain single-destination nav (identical to before).
  useEffect(() => {
    if (!rideId || status !== 'in_progress' || !driverLocation) return;
    if (inAppNav.isNavigating || inAppNav.isLoading) return;
    if (autoRetargetedRef.current) return;

    if (dropoffLocation) {
      autoRetargetedRef.current = true;
      // Trip is starting (passenger aboard) → play the welcome message first.
      inAppNav.startNavigation(dropoffLocation, pendingWaypoints, { intro: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, !!driverLocation, inAppNav.isNavigating, inAppNav.isLoading]);

  // Re-thread the active trip nav when the pending-stop list changes (the
  // passenger added a stop, or the driver departed one). No-op (deduped inside
  // updateNavWaypoints) when the list is unchanged.
  const pendingKey = pendingWaypoints.map((w) => `${w.latitude},${w.longitude}`).join('|');
  useEffect(() => {
    if (status !== 'in_progress' || !inAppNav.isNavigating) return;
    inAppNav.updateNavWaypoints(pendingWaypoints);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, status, inAppNav.isNavigating]);
}
