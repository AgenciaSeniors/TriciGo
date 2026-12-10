import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { fetchRoute, haversineDistance, estimateRoadDistance, rideEtaPhase } from '@tricigo/utils';
import type { GeoPoint, RideEtaPhase } from '@tricigo/utils';
import { etaNeedsRecalc } from './etaRecalc';

/** Average speed fallback: 20 km/h for Havana urban traffic */
const FALLBACK_SPEED_MS = (20 * 1000) / 3600;

/** Minimum interval between OSRM recalculations (ms) */
const THROTTLE_MS = 30_000;

/** Minimum driver movement (meters) before triggering recalculation */
const MIN_MOVE_M = 50;

export interface ETAResult {
  /** ETA in minutes, null if unknown */
  etaMinutes: number | null;
  /**
   * The leg etaMinutes was measured for: to the pickup or to the dropoff. Null
   * when it measures neither (the driver already arrived, the ride ended). The
   * value can lag a status change until the next route answers (TG-71).
   */
  etaPhase: RideEtaPhase | null;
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
}: UseETAParams): ETAResult {
  const [etaMinutes, setEtaMinutes] = useState<number | null>(null);
  const [etaPhase, setEtaPhase] = useState<RideEtaPhase | null>(null);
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

    if (rideStatus === 'accepted' || rideStatus === 'driver_en_route') {
      destination = pickupLocation;
    } else if (rideStatus === 'in_progress') {
      destination = dropoffLocation;
    } else if (rideStatus === 'arrived_at_pickup') {
      // Driver already at pickup — ETA is 0
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(0);
      setEtaPhase(null);
      setDistanceRemainingM(0);
      return;
    } else if (rideStatus === 'arrived_at_destination') {
      // Driver already at destination — ETA is 0
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(0);
      setEtaPhase(null);
      setDistanceRemainingM(0);
      return;
    } else {
      // Completed/canceled/etc — no ETA needed
      requestSeqRef.current++;
      lastTargetKeyRef.current = null;
      setIsCalculating(false); // the dropped request will not clear it
      setEtaMinutes(null);
      setEtaPhase(null);
      return;
    }

    if (!destination) return;
    const phase = rideEtaPhase(rideStatus);

    // Throttle and skip-if-not-moved, unless the destination changed (R6-04).
    const now = Date.now();
    const targetKey = `${destination.latitude},${destination.longitude}`;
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
      const route = await fetchRoute(
        { lat: driverLocation.latitude, lng: driverLocation.longitude },
        { lat: destination.latitude, lng: destination.longitude },
      );

      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      if (route) {
        // BUG-072: Show "< 1 min" (0) when ETA is under 1 minute instead of rounding up to 1
        const rawMinutes = route.duration_s / 60;
        setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
        setEtaPhase(phase);
        setDistanceRemainingM(route.distance_m);
      } else {
        // Fallback: haversine + road factor + average speed
        const straight = haversineDistance(driverLocation, destination);
        const road = estimateRoadDistance(straight);
        const seconds = road / FALLBACK_SPEED_MS;
        const rawMinutes = seconds / 60;
        setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
        setEtaPhase(phase);
      }
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      // Fallback on error
      const straight = haversineDistance(driverLocation, destination);
      const road = estimateRoadDistance(straight);
      const seconds = road / FALLBACK_SPEED_MS;
      const rawMinutes = seconds / 60;
      setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
      setEtaPhase(phase);
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) setIsCalculating(false);
    }
  }, [driverLocation, pickupLocation, dropoffLocation, rideStatus]);

  // Calculate on mount and when dependencies change
  useEffect(() => {
    // Set initial estimate from ride data if available. The ride's estimated
    // duration is the trip itself, pickup to dropoff, so it only stands in for
    // the dropoff leg: before the pickup it showed the trip as the driver's
    // wait ("Llega en ~12 min" from a driver 2 minutes away, TG-71).
    if (etaMinutes === null && estimatedDurationS && rideStatus === 'in_progress') {
      const rawMinutes = estimatedDurationS / 60;
      setEtaMinutes(rawMinutes < 1 ? 0 : Math.round(rawMinutes));
      setEtaPhase('dropoff');
    }

    calculateETA();
  }, [calculateETA, estimatedDurationS, rideStatus]);

  return useMemo(
    () => ({ etaMinutes, etaPhase, distanceRemainingM, isCalculating }),
    [etaMinutes, etaPhase, distanceRemainingM, isCalculating],
  );
}
