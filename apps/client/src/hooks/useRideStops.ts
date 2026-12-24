import { useEffect, useState } from 'react';
import { rideService } from '@tricigo/api';
import type { GeoPoint } from '@tricigo/utils';
import { isFinitePoint } from '@/lib/mapGeometry';
import { stopsForSummary, type RideStop } from '@/lib/rideStops';
import { useShownAddress } from '@/lib/useShownAddress';

type StopRow = { sort_order: number; address: string | null; location?: GeoPoint };

/** A read that failed is tried again: a cut of the signal left the search without its stops (TG-8). */
const RETRY_MS = { first: 3000, most: 30_000 };

/** Where the map draws the stops, in order. */
export const stopPoints = (stops: readonly RideStop[]): GeoPoint[] => stops.map((stop) => stop.location).filter(isFinitePoint);

/**
 * The stops of a ride, for the finished-ride screen and the ride detail
 * (QA R6-08: both showed only pickup → dropoff). While they cannot be read the
 * route shows without stops, and they are asked for again. The rows are kept with the ride they belong to,
 * so another ride never shows them while its own load is pending or failed
 * (cross-review R1-03).
 */
export function useRideStops(
  rideId: string | null | undefined,
  label: (n: number) => string,
): RideStop[] {
  const { shownAddress } = useShownAddress();
  const [loaded, setLoaded] = useState<{ rideId: string; rows: StopRow[] } | null>(null);
  useEffect(() => {
    if (!rideId) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = (retryMs: number) => {
      rideService.getRideWaypoints(rideId)
        .then((rows) => { if (!cancelled) setLoaded({ rideId, rows }); })
        // In the background the phone holds the timer and fires it on the way back.
        .catch(() => { if (!cancelled) timer = setTimeout(() => read(Math.min(retryMs * 2, RETRY_MS.most)), retryMs); });
    };
    read(RETRY_MS.first);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [rideId]);
  const rows = rideId && loaded?.rideId === rideId ? loaded.rows : [];
  return stopsForSummary(rows, label).map((stop) => ({ ...stop, address: shownAddress(stop.address) }));
}
