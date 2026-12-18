import { useCallback, useEffect, useState } from 'react';
import type { RideSplit } from '@tricigo/types';
import { rideService } from '../services/ride.service';

export function useRideSplitRows(rideId: string | undefined, pollMs?: number) {
  const [result, setResult] = useState<{ rideId: string; rows: RideSplit[] }>();
  const [request, setRequest] = useState(0);
  const reload = useCallback(() => setRequest((value) => value + 1), []);

  useEffect(() => {
    if (!rideId) return;
    let canceled = false;
    let reading = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      if (reading) return;
      reading = true;
      try {
        const rows = await rideService.getSplitsForRide(rideId);
        failures = 0;
        if (!canceled) setResult({ rideId, rows });
      } catch {
        // Keep the last successful snapshot of this ride. Without a poll nothing would
        // read again, so a failed read retries on its own, more slowly each time.
        failures += 1;
        if (!canceled && !pollMs) retry = setTimeout(load, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
      } finally {
        reading = false;
      }
    };
    void load();
    const interval = pollMs ? setInterval(load, pollMs) : undefined;
    return () => {
      canceled = true;
      clearInterval(interval);
      clearTimeout(retry);
    };
  }, [rideId, pollMs, request]);

  return { rows: result?.rideId === rideId ? result?.rows : undefined, reload };
}
