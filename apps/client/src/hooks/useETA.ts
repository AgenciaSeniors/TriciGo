import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { fetchVehicleRoute } from '@tricigo/api';
import { haversineDistance, rideEtaPhase, tripLeftGuessM, vehicleTripMinutes } from '@tricigo/utils';
import type { ServiceTypeSlug } from '@tricigo/types';
import type { GeoPoint, RideEtaPhase } from '@tricigo/utils';
import { etaNeedsRecalc } from './etaRecalc';

/** Average speed fallback: 20 km/h for Havana urban traffic */
const FALLBACK_SPEED_MS = (20 * 1000) / 3600;

/** Minimum interval between OSRM recalculations (ms) */
const THROTTLE_MS = 30_000;

/** Minimum driver movement (meters) before triggering recalculation */
const MIN_MOVE_M = 50;

/** One list for "no stops": a new one per render would recalculate every time. */
const NO_STOPS: GeoPoint[] = [];

/** Whole minutes; under one minute is 0, shown as "< 1 min" (BUG-072). */
function toMinutes(seconds: number): number {
  const minutes = seconds / 60;
  return minutes < 1 ? 0 : Math.round(minutes);
}

export interface ETAResult {
  /** ETA in minutes, null if unknown */
  etaMinutes: number | null;
  /**
   * The leg etaMinutes was measured for: to the pickup or to the dropoff. Null
   * when it measures neither (the driver already arrived, the ride ended). The
   * value can lag a status change until the next route answers (TG-71).
   */
  etaPhase: RideEtaPhase | null;
  /**
   * The stops etaMinutes was measured through. Like the leg, it can lag a stop
   * just added until the next route answers.
   */
  etaStops: GeoPoint[];
  /** Distance remaining to destination in meters */
  distanceRemainingM: number | null;
  /** The car's route uses a stretch this ride's vehicle may not (TG-89): a straight line says little. */
  carRouteForbidden: boolean;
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
  /** The stops the driver has not marked yet, in visit order */
  pendingStops?: GeoPoint[];
  /**
   * The ride's vehicle. With it, the minutes are the vehicle's over the distance left, the
   * booking card's model (TG-107); without it, the router's driving time (a car's).
   */
  serviceType?: ServiceTypeSlug | null;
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
  pendingStops = NO_STOPS,
  serviceType = null,
}: UseETAParams): ETAResult {
  const [etaMinutes, setEtaMinutes] = useState<number | null>(null);
  const [etaPhase, setEtaPhase] = useState<RideEtaPhase | null>(null);
  const [etaStops, setEtaStops] = useState<GeoPoint[]>(NO_STOPS);
  const [distanceRemainingM, setDistanceRemainingM] = useState<number | null>(null);
  const [carRouteForbidden, setCarRouteForbidden] = useState(false);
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
    // The stops come after the pickup: the way to it goes through none.
    const stops = phase === 'dropoff' ? pendingStops : NO_STOPS;

    // Throttle and skip-if-not-moved, unless the destination changed (R6-04) or
    // the stops on the way did (TG-71).
    const now = Date.now();
    // The vehicle is part of the target: its minutes change with it (TG-107).
    const targetKey = `${serviceType ?? ''}|${[...stops, destination].map((p) => `${p.latitude},${p.longitude}`).join(';')}`;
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

    // Fallback: the same guess as the distance left, at an average speed
    const guess = () => {
      const guessM = tripLeftGuessM(driverLocation, stops, destination);
      setEtaMinutes(serviceType ? vehicleTripMinutes(guessM, serviceType) : toMinutes(guessM / FALLBACK_SPEED_MS));
      setEtaPhase(phase);
      setEtaStops(stops);
      setCarRouteForbidden(false);
    };

    try {
      const route = await fetchVehicleRoute(
        [driverLocation, ...stops, destination].map((p) => ({ lat: p.latitude, lng: p.longitude })),
        serviceType,
      );

      if (!mountedRef.current || seq !== requestSeqRef.current) return;

      if (route) {
        setEtaMinutes(serviceType ? vehicleTripMinutes(route.distance_m, serviceType) : toMinutes(route.duration_s));
        setEtaPhase(phase);
        setEtaStops(stops);
        setDistanceRemainingM(route.distance_m);
        setCarRouteForbidden(!!route.vehicle_route);
      } else {
        guess();
      }
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      guess();
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) setIsCalculating(false);
    }
  }, [driverLocation, pickupLocation, dropoffLocation, rideStatus, pendingStops, serviceType]);

  // Calculate on mount and when dependencies change
  useEffect(() => {
    calculateETA();
  }, [calculateETA]);

  // Until something is measured, the ride's own estimate. It is the trip itself,
  // pickup to dropoff, so it only stands in for the dropoff leg: before the pickup
  // it showed the trip as the driver's wait ("Llega en ~12 min" from a driver 2
  // minutes away, TG-71). The server counts the ride's stops in it.
  // Rounded up like the booking card, so the first figure of the trip is the one booked (TG-107).
  const estimatedMinutes = etaMinutes === null && estimatedDurationS && rideStatus === 'in_progress'
    ? (estimatedDurationS < 60 ? 0 : Math.ceil(estimatedDurationS / 60))
    : null;

  return useMemo(
    () => (estimatedMinutes !== null
      ? { etaMinutes: estimatedMinutes, etaPhase: 'dropoff' as const, etaStops: pendingStops, distanceRemainingM, carRouteForbidden, isCalculating }
      : { etaMinutes, etaPhase, etaStops, distanceRemainingM, carRouteForbidden, isCalculating }),
    [estimatedMinutes, pendingStops, etaMinutes, etaPhase, etaStops, distanceRemainingM, carRouteForbidden, isCalculating],
  );
}
