import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { fetchRoute, haversineDistance, estimateRoadDistance } from '@tricigo/utils';
import type { GeoPoint } from '@tricigo/utils';
import { etaNeedsRecalc } from './etaRecalc';
// fetchRoute is called through fetchRouteViaStops now (TG-87); its import line
// stays as master has it so the open TG-71 change to that line merges.
import { fetchRouteViaStops, stopsKey, straightLineViaStopsM } from '@/lib/routeViaStops';

/** Average speed fallback: 20 km/h for Havana urban traffic */
const FALLBACK_SPEED_MS = (20 * 1000) / 3600;

/** Minimum interval between OSRM recalculations (ms) */
const THROTTLE_MS = 30_000;

/** Minimum driver movement (meters) before triggering recalculation */
const MIN_MOVE_M = 50;

export interface ETAResult {
  /** ETA in minutes, null if unknown */
  etaMinutes: number | null;
  /** Distance remaining to destination in meters */
  distanceRemainingM: number | null;
  /** Whether we're currently recalculating */
  isCalculating: boolean;
}

interface UseETAParams {
  /** Current driver position from real-time tracking */
  driverLocation: GeoPoint | null;
  /** Pickup coordinates */
  pickupLocation: { latitude: number; longitude: number } | null;
  /** Dropoff coordinates */
  dropoffLocation: { latitude: number; longitude: number } | null;
  /** Current ride status */
  rideStatus: string | null;
  /** Static estimate from ride (fallback) */
  estimatedDurationS?: number | null;
  /**
   * TG-87: the stops the driver has not left yet, in visit order. The minutes
   * to the dropoff go through them.
   */
  pendingStops?: GeoPoint[] | null;
}

/**
 * Hook that calculates real-time ETA using OSRM routing.
 * Throttled to max 1 request per 30s and only when driver moves > 50m.
 * Falls back to haversine-based estimate if OSRM fails.
 */
export function useETA({
  driverLocation,
  pickupLocation,
  dropoffLocation,
  rideStatus,
  estimatedDurationS,
  pendingStops = null,
}: UseETAParams): ETAResult {
  const [etaMinutes, setEtaMinutes] = useState<number | null>(null);
  const [distanceRemainingM, setDistanceRemainingM] = useState<number | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const lastCalcRef = useRef(0);
  const lastDriverPosRef = useRef<GeoPoint | null>(null);
  const lastTargetKeyRef = useRef<string | null>(null);
  // Only the latest request may write: a route for the previous destination
  // that answers late must not overwrite the current ETA (cross-review R1-01).
  const requestSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const calculateETA = useCallback(async () => {
    if (!driverLocation) return;

    // Determine destination based on status
    let destination: { latitude: number; longitude: number } | null = null;
    // The stops count only on the way to the dropoff.
    let via: GeoPoint[] | null = null;

    if (rideStatus === 'accepted' || rideStatus === 'driver_en_route') {
      destination = pickupLocation;
    } else if (rideStatus === 'in_progress') {
      destination = dropoffLocation;
      via = pendingStops;
    } else if (rideStatus === 'arrived_at_pickup') {
      // Driver already at pickup — ETA is 0
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(0);
      setDistanceRemainingM(0);
      return;
    } else if (rideStatus === 'arrived_at_destination') {
      // Driver already at destination — ETA is 0
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(0);
      setDistanceRemainingM(0);
      return;
    } else {
      // Completed/canceled/etc — no ETA needed
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(null);
      return;
    }

    if (!destination) return;

    // Throttle and skip-if-not-moved, unless the destination changed (R6-04).
    const now = Date.now();
    // A stop added or left is a new target (TG-87).
    const targetKey = `${destination.latitude},${destination.longitude}#${stopsKey(via)}`;
    if (!etaNeedsRecalc({
      now,
      lastCalcAt: lastCalcRef.current,
      throttleMs: THROTTLE_MS,
      movedM: lastDriverPosRef.current ? haversineDistance(lastDriverPosRef.current, driverLocation) : null,
      minMoveM: MIN_MOVE_M,
      targetKey,
      lastTargetKey: lastTargetKeyRef.current,
    })) return;

    lastCalcRef.current = now;
    lastDriverPosRef.current = driverLocation;
    lastTargetKeyRef.current = targetKey;
    const seq = ++requestSeqRef.current;
    setIsCalculating(true);

    try {
      const route = await fetchRouteViaStops(driverLocation, via, destination);

      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      if (route) {
        // BUG-072: Show "< 1 min" (0) when ETA is under 1 minute instead of rounding up to 1
        const rawMinutes = route.duration_s / 60;
        setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
        setDistanceRemainingM(route.distance_m);
      } else {
        // Fallback: haversine + road factor + average speed
        const straight = straightLineViaStopsM(driverLocation, via, destination);
        const road = estimateRoadDistance(straight);
        const seconds = road / FALLBACK_SPEED_MS;
        const rawMinutes = seconds / 60;
        setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
      }
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      // Fallback on error
      const straight = straightLineViaStopsM(driverLocation, via, destination);
      const road = estimateRoadDistance(straight);
      const seconds = road / FALLBACK_SPEED_MS;
      const rawMinutes = seconds / 60;
      setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) setIsCalculating(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the stops by value (TG-87)
  }, [driverLocation, pickupLocation, dropoffLocation, rideStatus, stopsKey(pendingStops)]);

  // Calculate on mount and when dependencies change
  useEffect(() => {
    // Set initial estimate from ride data if available
    if (etaMinutes === null && estimatedDurationS) {
      const rawMinutes = estimatedDurationS / 60;
      setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
    }

    calculateETA();
  }, [calculateETA, estimatedDurationS]);

  return useMemo(() => ({ etaMinutes, distanceRemainingM, isCalculating }), [etaMinutes, distanceRemainingM, isCalculating]);
}
