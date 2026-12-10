/**
 * useNearDropoffPulse — extracted from DriverTripView for PR-A.
 *
 * DE-2.2: detects when the driver is within 80m of the dropoff during
 * in_progress (and there is no pending waypoint). When proximity is
 * first detected:
 *   - sets `nearDropoff = true`
 *   - fires a single light haptic
 *   - emits `driver_near_dropoff` validation event (once per ride)
 *
 * TG-108: the 1.0–1.05 scale pulse it used to run is gone: scaling the
 * step button made it wider than its column.
 *
 * Behavior preserved verbatim from inline version.
 */
import { useEffect, useRef, useState } from 'react';
import { trackValidationEvent } from '@tricigo/api';
import { triggerHaptic, haversineDistance } from '@tricigo/utils';

interface UseNearDropoffPulseArgs {
  rideId: string | null | undefined;
  status: string | null | undefined;
  dropoffLocation: { latitude: number; longitude: number } | null | undefined;
  driverLocation: { latitude: number; longitude: number } | null;
  /** When a waypoint is still pending, dropoff proximity is irrelevant. */
  hasPendingWaypoint: boolean;
}

interface UseNearDropoffPulseResult {
  nearDropoff: boolean;
}

export function useNearDropoffPulse({
  rideId,
  status,
  dropoffLocation,
  driverLocation,
  hasPendingWaypoint,
}: UseNearDropoffPulseArgs): UseNearDropoffPulseResult {
  const [nearDropoff, setNearDropoff] = useState(false);
  const trackedRef = useRef(false);
  const prevRef = useRef(false);

  // Proximity detection
  useEffect(() => {
    if (status !== 'in_progress' || !driverLocation || hasPendingWaypoint) {
      setNearDropoff(false);
      return;
    }

    // HF-3: Guard against null dropoff coordinates
    if (!dropoffLocation?.latitude || !dropoffLocation?.longitude) {
      setNearDropoff(false);
      return;
    }

    const dist = haversineDistance(driverLocation, dropoffLocation);

    if (dist < 80) {
      setNearDropoff(true);
      if (!prevRef.current) {
        prevRef.current = true;
        triggerHaptic('light');
      }
      if (!trackedRef.current && rideId) {
        trackedRef.current = true;
        trackValidationEvent('driver_near_dropoff', {
          distance_m: Math.round(dist),
        }, rideId);
      }
    } else {
      setNearDropoff(false);
      prevRef.current = false;
      trackedRef.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driverLocation?.latitude, driverLocation?.longitude, status, hasPendingWaypoint]);

  return { nearDropoff };
}
