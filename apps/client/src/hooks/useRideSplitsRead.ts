import { useCallback, useEffect, useRef, useState } from 'react';
import { rideService } from '@tricigo/api';
import { useRideStore } from '@/stores/ride.store';

/**
 * Reads the splits of a split ride into the store and says whether a read of THIS ride
 * landed (TG-109, TG-111 R1). An empty list is not proof of a read: `is_split` stays true
 * after every invite is withdrawn. A failed read is tried again on its own, with backoff,
 * and `readAgainIfFailed` reads at once when something (a realtime change) says it may work.
 *
 * `refreshKey` reads again when it changes (the ride's status): a declined invite deletes
 * its row, and the realtime channel only hears inserts and updates. A read that landed
 * once for this ride keeps counting while a later one is in flight.
 */
export function useRideSplitsRead(rideId: string | undefined, isSplit: boolean | undefined, refreshKey?: unknown) {
  const refreshSplits = useRideStore((s) => s.refreshSplits);
  const [readRideId, setReadRideId] = useState<string | null>(null);
  const readAgainRef = useRef<() => void>(() => {});

  useEffect(() => {
    readAgainRef.current = () => {};
    if (!rideId || !isSplit) return;
    let canceled = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const readSplits = () => {
      clearTimeout(retry);
      retry = undefined;
      refreshSplits(rideId, () => rideService.getSplitsForRide(rideId))
        .then(() => {
          failures = 0;
          if (!canceled) setReadRideId(rideId);
        })
        .catch(() => {
          if (canceled) return;
          failures += 1;
          retry = setTimeout(readSplits, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
        });
    };
    readSplits();
    readAgainRef.current = () => { if (retry) readSplits(); };
    return () => {
      canceled = true;
      clearTimeout(retry);
      readAgainRef.current = () => {};
    };
  }, [rideId, isSplit, refreshKey, refreshSplits]);

  const readAgainIfFailed = useCallback(() => readAgainRef.current(), []);
  return { splitsRead: rideId != null && readRideId === rideId, readAgainIfFailed };
}
