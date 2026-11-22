import { useEffect, useState } from 'react';
import { rideService } from '@tricigo/api';
import { stopsForSummary } from '@/lib/rideStops';

/**
 * The stops of a ride, for the finished-ride screen and the ride detail
 * (QA R6-08: both showed only pickup → dropoff). Best-effort: on error the
 * route shows without stops, as before.
 */
export function useRideStops(
  rideId: string | null | undefined,
  label: (n: number) => string,
): Array<{ address: string; label: string }> {
  const [waypoints, setWaypoints] = useState<Array<{ sort_order: number; address: string | null }>>([]);
  useEffect(() => {
    if (!rideId) return;
    let cancelled = false;
    rideService.getRideWaypoints(rideId)
      .then((w) => { if (!cancelled) setWaypoints(w); })
      .catch(() => { /* route without stops */ });
    return () => { cancelled = true; };
  }, [rideId]);
  return stopsForSummary(waypoints, label);
}
