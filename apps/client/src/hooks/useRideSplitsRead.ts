import { useCallback, useEffect, useRef } from 'react';
import type { Ride } from '@tricigo/types';
import { rideService } from '@tricigo/api';
import { useRideStore } from '@/stores/ride.store';
import { isClosedRide } from '@/stores/rideSplits';

/**
 * Reads the splits of a split ride into the store and says whether a read of THIS ride
 * landed (TG-109, TG-111 R1). An empty list is not proof of a read: `is_split` stays true
 * after every invite is withdrawn. Once the ride is closed only a read that started after
 * the close counts: one from before may miss an invite accepted and charged since.
 *
 * It reads again when the ride's status changes, and every `pollMs` where nothing else brings
 * the changes: a declined invite deletes its row, and the realtime channel only hears inserts
 * and updates. A read that failed, or that was dropped for a newer one that did not land
 * either, is tried again on its own, with backoff; `readAgainIfFailed` reads at once when
 * something (a realtime change) says it may work.
 */
export function useRideSplitsRead(
  ride: Pick<Ride, 'id' | 'status' | 'is_split'> | null | undefined,
  pollMs?: number,
) {
  const rideId = ride?.id;
  const isSplit = ride?.is_split;
  const status = ride?.status;
  const refreshSplits = useRideStore((s) => s.refreshSplits);
  const landed = useRideStore((s) => s.splitsRead);
  const readAgainRef = useRef<() => void>(() => {});

  useEffect(() => {
    readAgainRef.current = () => {};
    if (!rideId || !isSplit) return;
    let canceled = false;
    let reading = false;
    let failures = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const readSplits = async () => {
      clearTimeout(retry);
      retry = undefined;
      reading = true;
      const before = useRideStore.getState().splitsRead;
      const applied = await refreshSplits(rideId, () => rideService.getSplitsForRide(rideId)).catch(() => false);
      reading = false;
      if (canceled) return;
      // Every read that lands leaves a new mark: another screen's counts as this one's.
      if (applied || useRideStore.getState().splitsRead !== before) {
        failures = 0;
        return;
      }
      failures += 1;
      retry = setTimeout(readSplits, Math.min(30_000, 2_000 * 2 ** (failures - 1)));
    };
    void readSplits();
    readAgainRef.current = () => { if (retry) void readSplits(); };
    const poll = pollMs ? setInterval(() => { if (!reading && !retry) void readSplits(); }, pollMs) : undefined;
    return () => {
      canceled = true;
      clearTimeout(retry);
      clearInterval(poll);
      readAgainRef.current = () => {};
    };
  }, [rideId, isSplit, status, pollMs, refreshSplits]);

  const readAgainIfFailed = useCallback(() => readAgainRef.current(), []);
  const splitsRead = rideId != null && landed?.rideId === rideId
    && (landed.closed || !isClosedRide(status));
  return { splitsRead, readAgainIfFailed };
}
