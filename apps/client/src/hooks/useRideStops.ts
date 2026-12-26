import { useEffect, useMemo, useState } from 'react';
import { rideService } from '@tricigo/api';
import type { GeoPoint } from '@tricigo/utils';
import { askUntilAnswered } from '@/lib/askUntilAnswered';
import { isFinitePoint } from '@/lib/mapGeometry';
import { stopsForSummary, type RideStop } from '@/lib/rideStops';
import { useShownAddress } from '@/lib/useShownAddress';

type StopRow = { sort_order: number; address: string | null; location?: GeoPoint };

/** Where the map draws the stops, in order: the same array while they are the same places, so the map does not draw again. */
export function useStopPoints(stops: readonly RideStop[]): GeoPoint[] {
  const points = stops.map((stop) => stop.location).filter(isFinitePoint);
  const key = points.map((p) => `${p.latitude},${p.longitude}`).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the key says what is in the array
  return useMemo(() => points, [key]);
}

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
    return askUntilAnswered(() => rideService.getRideWaypoints(rideId), (rows) => setLoaded({ rideId, rows }));
  }, [rideId]);
  const rows = rideId && loaded?.rideId === rideId ? loaded.rows : [];
  return stopsForSummary(rows, label).map((stop) => ({ ...stop, address: shownAddress(stop.address) }));
}
