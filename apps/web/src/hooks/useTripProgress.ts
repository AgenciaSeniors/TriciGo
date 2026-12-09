'use client';

import { useEffect, useRef, useMemo, useState } from 'react';
import { followAlongRoute, formatArrivalTime } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';

/** Minimum interval between recalculations (ms) */
const THROTTLE_MS = 5_000;

interface UseTripProgressParams {
  driverLocation: GeoPoint | null;
  routeCoordinates: GeoPoint[] | null;
  totalDistanceM: number | null;
  etaMinutes: number | null;
  rideStatus: string | null;
}

interface TripProgressResult {
  progressPercent: number;
  distanceRemainingM: number;
  distanceRemainingKm: string;
  etaMinutes: number | null;
  arrivalTime: string | null;
  isActive: boolean;
}

const INACTIVE_RESULT: TripProgressResult = {
  progressPercent: 0,
  distanceRemainingM: 0,
  distanceRemainingKm: '0.0',
  etaMinutes: null,
  arrivalTime: null,
  isActive: false,
};

/**
 * Web port of the mobile client's `useTripProgress` (apps/client/src/hooks).
 * Calculates trip progress by projecting the driver's current position onto
 * the route polyline. Progress is monotonic (never decreases).
 *
 * The driver is followed along the route from fix to fix (`followAlongRoute`), so a
 * route that passes a place twice (to a stop and back the same street) is read on the
 * pass the driver is on; it jumped back to the way out (TG-78 follow-up). What is left is
 * measured on the route the driver is followed on, and the progress is the share of the
 * planned total that is no longer left.
 *
 * Only active when rideStatus is 'in_progress' or 'arrived_at_destination'.
 */
export function useTripProgress({
  driverLocation,
  routeCoordinates,
  totalDistanceM,
  etaMinutes,
  rideStatus,
}: UseTripProgressParams): TripProgressResult {
  const isActive = rideStatus === 'in_progress' || rideStatus === 'arrived_at_destination';

  const [progress, setProgress] = useState({
    progressPercent: 0,
    distanceRemainingM: 0,
  });

  const lastCalcRef = useRef(0);
  const maxProgressRef = useRef(0);
  // Where the driver was along the route at the last calculation, and on which route.
  const lastAlongRef = useRef<number | null>(null);
  const lastRouteRef = useRef<GeoPoint[] | null>(null);

  // Reset monotonic tracker when ride becomes inactive
  useEffect(() => {
    if (!isActive) {
      maxProgressRef.current = 0;
      lastAlongRef.current = null;
      lastRouteRef.current = null;
      setProgress({ progressPercent: 0, distanceRemainingM: 0 });
    }
  }, [isActive]);

  // Recalculate progress when driver moves (throttled)
  useEffect(() => {
    if (!isActive) return;

    // Force 100% when arrived at destination
    if (rideStatus === 'arrived_at_destination') {
      maxProgressRef.current = 100;
      setProgress({ progressPercent: 100, distanceRemainingM: 0 });
      return;
    }

    if (!driverLocation || !routeCoordinates || routeCoordinates.length < 2 || !totalDistanceM) {
      return;
    }

    // Throttle recalculation
    const now = Date.now();
    if (now - lastCalcRef.current < THROTTLE_MS) return;
    lastCalcRef.current = now;

    // A new route (a live one is fetched again from where the driver is): the position
    // along it starts over.
    if (routeCoordinates !== lastRouteRef.current) {
      lastRouteRef.current = routeCoordinates;
      lastAlongRef.current = null;
    }
    // What is left is this route's length past the driver. A live route starts where the
    // driver was when it was fetched, so the planned total minus the distance along it
    // went back up with every new live route.
    const { alongM, remainingM } = followAlongRoute(driverLocation, routeCoordinates, lastAlongRef.current);
    lastAlongRef.current = alongM;

    const rawPercent = Math.min(100, Math.max(0, (1 - remainingM / totalDistanceM) * 100));

    // Monotonic: never decrease
    const clampedPercent = Math.max(rawPercent, maxProgressRef.current);
    maxProgressRef.current = clampedPercent;

    setProgress({
      progressPercent: Math.round(clampedPercent * 10) / 10,
      distanceRemainingM: remainingM,
    });
  }, [isActive, driverLocation, routeCoordinates, totalDistanceM, rideStatus]);

  return useMemo<TripProgressResult>(() => {
    if (!isActive) return INACTIVE_RESULT;

    const remainingKm = progress.distanceRemainingM / 1000;

    // Scale ETA proportionally to remaining progress
    let scaledEta: number | null = null;
    if (etaMinutes != null && progress.progressPercent < 100) {
      const remainingFraction = 1 - progress.progressPercent / 100;
      scaledEta = Math.max(1, Math.round(etaMinutes * remainingFraction));
    } else if (progress.progressPercent >= 100) {
      scaledEta = 0;
    }

    return {
      progressPercent: progress.progressPercent,
      distanceRemainingM: progress.distanceRemainingM,
      distanceRemainingKm: remainingKm.toFixed(1),
      etaMinutes: scaledEta,
      arrivalTime: scaledEta != null && scaledEta > 0 ? formatArrivalTime(scaledEta) : null,
      isActive: true,
    };
  }, [isActive, progress, etaMinutes]);
}
