import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { sharedByRiderKey } from '@/lib/sharedTrip';
import { useRefreshOnFocus } from './useRefreshOnFocus';

/**
 * Whether the rider shared this ride's tracking link (R2-06), stored per ride
 * in AsyncStorage.
 *
 * The mark is read on mount, when the ride changes, and when the screen or the
 * app gets the focus back: the link can also be shared from Profile → Safety
 * or the ride detail, which only store the mark. A local change (share,
 * revoke) makes every read that started before it stale, so a slow read can
 * no longer undo a share that just happened (cross-review fix-qa-round6-v2,
 * round 2). The mark is kept with its ride: another ride never shows it.
 *
 * `markShared` runs after the share flow stored the mark (`shareRideLink`
 * awaits the write first), and `clearShared` removes it before showing the
 * ride as not shared, so a read that starts after either sees the new value.
 */
export function useRideSharedMark(rideId: string | undefined): {
  sharedByRider: boolean;
  markShared: () => void;
  clearShared: () => Promise<void>;
} {
  const [mark, setMark] = useState<{ rideId: string; shared: boolean } | null>(null);
  const versionRef = useRef(0);
  /** Makes every read already started stale. */
  const invalidateReads = useCallback(() => { versionRef.current += 1; }, []);

  const read = useCallback(() => {
    if (!rideId) return;
    const version = ++versionRef.current;
    AsyncStorage.getItem(sharedByRiderKey(rideId))
      .then((value) => {
        if (version === versionRef.current) setMark({ rideId, shared: value === '1' });
      })
      .catch(() => { /* not shared */ });
  }, [rideId]);

  useEffect(() => {
    read();
    // A ride change makes the reads of the previous ride stale.
    return invalidateReads;
  }, [read, invalidateReads]);
  useRefreshOnFocus(read);

  const markShared = useCallback(() => {
    if (!rideId) return;
    invalidateReads();
    setMark({ rideId, shared: true });
  }, [rideId, invalidateReads]);

  const clearShared = useCallback(async () => {
    if (!rideId) return;
    await AsyncStorage.removeItem(sharedByRiderKey(rideId)).catch(() => { /* the mark only lives on screen */ });
    invalidateReads();
    setMark({ rideId, shared: false });
  }, [rideId, invalidateReads]);

  const sharedByRider = !!rideId && mark !== null && mark.rideId === rideId && mark.shared;
  return { sharedByRider, markShared, clearShared };
}
