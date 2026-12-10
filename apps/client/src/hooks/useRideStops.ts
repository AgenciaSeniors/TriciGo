import { useEffect, useState } from 'react';
import { rideService } from '@tricigo/api';
import { stopsForSummary } from '@/lib/rideStops';
import { useShownAddress } from '@/lib/useShownAddress';

type StopRow = { sort_order: number; address: string | null };

/**
 * The stops of a ride, for the finished-ride screen and the ride detail
 * (QA R6-08: both showed only pickup → dropoff). Best-effort: on error the
 * route shows without stops. The rows are kept with the ride they belong to,
 * so another ride never shows them while its own load is pending or failed
 * (cross-review R1-03).
 */
export function useRideStops(
  rideId: string | null | undefined,
  label: (n: number) => string,
): Array<{ address: string; label: string }> {
  const { shownAddress } = useShownAddress();
  const [loaded, setLoaded] = useState<{ rideId: string; rows: StopRow[] } | null>(null);
  useEffect(() => {
    if (!rideId) return;
    let cancelled = false;
    rideService.getRideWaypoints(rideId)
      .then((rows) => { if (!cancelled) setLoaded({ rideId, rows }); })
      .catch(() => { if (!cancelled) setLoaded({ rideId, rows: [] }); });
    return () => { cancelled = true; };
  }, [rideId]);
  const rows = rideId && loaded?.rideId === rideId ? loaded.rows : [];
  return stopsForSummary(rows, label).map((stop) => ({ ...stop, address: shownAddress(stop.address) }));
}
