import { useCallback, useEffect } from 'react';
import { driverService, serverNowMs } from '@tricigo/api';
import { useOfferPauseStore } from '@/stores/offerPause.store';
import { useRefreshOnFocus } from './useRefreshOnFocus';

/**
 * The end of the driver's pause of offers after cancelling a ride (00726, TG-64), or null.
 * Read from the server when the screen gains focus or the app comes back; cleared when it ends.
 * A failed read keeps what the app knows.
 */
export function useOfferPause(): string | null {
  const pausedUntil = useOfferPauseStore((s) => s.pausedUntil);
  const setPausedUntil = useOfferPauseStore((s) => s.setPausedUntil);

  const refresh = useCallback(() => {
    driverService.getMyOfferPause().then((p) => {
      if (p !== undefined) setPausedUntil(p?.paused_until ?? null);
    }).catch(() => { /* keep what we know */ });
  }, [setPausedUntil]);
  useRefreshOnFocus(refresh);

  useEffect(() => {
    if (!pausedUntil) return undefined;
    const left = Date.parse(pausedUntil) - serverNowMs();
    if (!(left > 0)) {
      setPausedUntil(null);
      return undefined;
    }
    const id = setTimeout(() => setPausedUntil(null), Math.min(left + 1000, 2_000_000_000));
    return () => clearTimeout(id);
  }, [pausedUntil, setPausedUntil]);

  return pausedUntil && Date.parse(pausedUntil) > serverNowMs() ? pausedUntil : null;
}
