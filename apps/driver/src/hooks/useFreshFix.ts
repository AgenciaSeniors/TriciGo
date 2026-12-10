/**
 * Keeps the driver's fix fresh while the trip screen needs it (TG-108).
 *
 * The trip screen says nothing about being near or having arrived on a fix older than two
 * minutes (GPS_STALE_MS). During a trip the location watcher only calls back after the driver
 * moves 3 m, so a driver standing still with a working GPS got no new fix: after two minutes at
 * the destination the screen said "Sin GPS reciente" and hid "Ya terminé el viaje". When the last
 * fix is older than a minute this asks the phone for a current one (one try, 10 s at most, or the
 * OS's fix if it is under a minute old). Only a GPS that does not answer leaves the fix old.
 */
import { useEffect, useRef } from 'react';
import { acquirePosition } from '@/services/currentPosition';
import { useLocationStore } from '@/stores/location.store';

/** Ask for a new fix once the last one is this old. Under GPS_STALE_MS, so a working GPS never goes stale. */
export const FIX_REFRESH_AFTER_MS = 60_000;
const CHECK_EVERY_MS = 20_000;

function fixIsRecent(): boolean {
  const { fixAt, latitude } = useLocationStore.getState();
  return latitude != null && fixAt != null && Date.now() - fixAt < FIX_REFRESH_AFTER_MS;
}

export function useFreshFix(active: boolean): void {
  const busyRef = useRef(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;

    const check = async () => {
      if (busyRef.current || fixIsRecent()) return;
      busyRef.current = true;
      try {
        const got = await acquirePosition({
          attempts: 1,
          lastKnownMaxAgeMs: FIX_REFRESH_AFTER_MS,
          isCancelled: () => cancelled,
        });
        // A watcher fix may have arrived meanwhile: it is newer, keep it.
        if (cancelled || !got || fixIsRecent()) return;
        const store = useLocationStore.getState();
        store.setLocation(got.location.coords.latitude, got.location.coords.longitude, store.heading);
      } finally {
        busyRef.current = false;
      }
    };

    void check();
    const id = setInterval(() => { void check(); }, CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [active]);
}
