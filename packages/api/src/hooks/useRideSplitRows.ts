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
    const load = async () => {
      if (reading) return;
      reading = true;
      try {
        const rows = await rideService.getSplitsForRide(rideId);
        if (!canceled) setResult({ rideId, rows });
      } catch {
        // Keep the last successful snapshot of this ride.
      } finally {
        reading = false;
      }
    };
    void load();
    const interval = pollMs ? setInterval(load, pollMs) : undefined;
    return () => {
      canceled = true;
      clearInterval(interval);
    };
  }, [rideId, pollMs, request]);

  return { rows: result?.rideId === rideId ? result?.rows : undefined, reload };
}
