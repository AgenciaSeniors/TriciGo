import { useMemo } from 'react';
import {
  estimateLeg,
  isSamePoint,
  tripLegFor,
  type GeoPoint,
  type LegProgress,
  type RouteLegMeasure,
  type TripLeg,
} from '@tricigo/utils';

/**
 * The one distance and time to the next point of the ride, for the whole trip screen
 * (TG-78): the title, the navigation banner and the far-pin sheet read this value.
 *
 * It used to be a throttled OSRM call (one per 30 s, and only after 50 m of movement)
 * from `Location.getLastKnownPositionAsync()`. It kept its last answer across statuses
 * — 0 min / 0 m set at arrived_at_pickup survived into the ride, «Destino en ~0 min»
 * 3.4 km away — and disagreed with the banner (whole steps) and the hint (a straight
 * line from another position source) on the same screen.
 *
 * Now, per render and from the same GPS fix as the rest of the screen:
 *   - with the in-app navigation running toward this leg's point, what is left along
 *     its route (the banner shows the very same value);
 *   - otherwise straight lines through the pending stops times the urban road factor
 *     (estimateLeg).
 * Nothing is carried from one status to the next, so nothing can go stale.
 */
export interface DriverETAResult {
  /** The leg being measured; null at a point (arrived_*) and outside a ride. */
  leg: TripLeg | null;
  /** What is left of it; null without a leg or a GPS fix. */
  progress: LegProgress | null;
  /** The in-app navigation runs toward this leg's point and measures it. */
  navigationOnLeg: boolean;
}

interface UseDriverETAParams {
  status: string | null | undefined;
  pickupLocation: GeoPoint | null;
  dropoffLocation: GeoPoint | null;
  /** Pending stops in visit order: the destination's leg goes through them. */
  pendingStops: GeoPoint[];
  /** The driver's position: the same fix the rest of the screen uses. */
  driverLocation: GeoPoint | null;
  /** The in-app navigation (useInAppNavigation). */
  navigation: {
    isNavigating: boolean;
    destination: GeoPoint | null;
    /** The leg it guides: a round trip's destination can be its pickup. */
    leg: TripLeg | null;
    progress: RouteLegMeasure | null;
  };
}

export function useDriverETA({
  status,
  pickupLocation,
  dropoffLocation,
  pendingStops,
  driverLocation,
  navigation,
}: UseDriverETAParams): DriverETAResult {
  const leg = tripLegFor(status);
  const target = leg === 'pickup' ? pickupLocation : leg === 'dropoff' ? dropoffLocation : null;
  const navigationOnLeg =
    !!target &&
    navigation.isNavigating &&
    navigation.leg === leg &&
    isSamePoint(navigation.destination, target);

  const stops = leg === 'dropoff' ? pendingStops : [];
  const stopsKey = stops.map((s) => `${s.latitude},${s.longitude}`).join('|');
  const estimate = useMemo(
    () => (target ? estimateLeg(driverLocation, target, stops) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [driverLocation?.latitude, driverLocation?.longitude, target?.latitude, target?.longitude, stopsKey],
  );

  if (!leg || !target) return { leg, progress: null, navigationOnLeg: false };
  if (navigationOnLeg && navigation.progress) {
    return { leg, progress: navigation.progress, navigationOnLeg };
  }
  return { leg, progress: estimate, navigationOnLeg };
}
