import { useCallback, useEffect, useState } from 'react';
import type { RideSplit } from '@tricigo/types';
import { ridePaymentPhase } from '@tricigo/utils';
import { rideService } from '../services/ride.service';

/**
 * The fare splits of a ride, or undefined while no read of them counts (TG-109).
 *
 * Once the ride is closed only a read that started after the close counts: an invite accepted
 * after the last poll was charged too, and the older list would say the invitee's part as the
 * requester's. `pollMs` reads again while the ride goes on; a closed ride is read once.
 */
export function useRideSplitRows(rideId: string | undefined, status: string | null | undefined, pollMs?: number) {
  const closed = ridePaymentPhase(status) === 'closed';
  const poll = closed ? undefined : pollMs;
  const [result, setResult] = useState<{ rideId: string; closed: boolean; rows: RideSplit[] }>();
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
        if (!canceled) setResult({ rideId, closed, rows });
      } catch {
        // Keep the last successful snapshot of this ride. Without a poll nothing would
        // read again, so a failed read retries on its own, more slowly each time.
        failures += 1;
        if (!canceled && !poll) retry = setTimeout(load, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
      } finally {
        reading = false;
      }
    };
    void load();
    const interval = poll ? setInterval(load, poll) : undefined;
    return () => {
      canceled = true;
      clearInterval(interval);
      clearTimeout(retry);
    };
  }, [rideId, closed, poll, request]);

  const counts = result?.rideId === rideId && (result?.closed || !closed);
  return { rows: counts ? result?.rows : undefined, reload };
}
