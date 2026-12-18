import { useCallback, useEffect, useRef, useState } from 'react';
import { walletService } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/**
 * What makes the home read the balance again around a trip (TG-110 B2): the trip on screen and its
 * step (the commission leaves the balance when it completes), or, with no trip on screen, the ride
 * last closed. Closing r1 turns "trip:r1:completed" into "closed:r1", so the read happens at once,
 * also when the driver goes offline right after (no minute poll then).
 */
export function homeCreditRefreshKey(
  trip: { id: string; status?: string | null } | null | undefined,
  lastRideId: string | null | undefined,
): string {
  return trip ? `trip:${trip.id}:${trip.status ?? ''}` : `closed:${lastRideId ?? ''}`;
}

/**
 * The driver's TriciCoin balance for the home sheet (TG-110 point 2): without credit he cannot
 * accept rides, and the home did not show it. Read when the home gains focus or the app comes back
 * (which covers the mount: one read, not two), when `refreshKey` changes (homeCreditRefreshKey),
 * when the connection comes back (R2: a read that failed offline is not left unanswered) and every
 * minute while online.
 *
 * null until the first read answers; a failed read keeps the last value. Another account's
 * balance is never shown: a change of account starts again at null.
 */
export function useHomeCredit(userId: string | null | undefined, isOnline: boolean, refreshKey: unknown): number | null {
  const [credit, setCredit] = useState<{ userId: string; amount: number } | null>(null);
  const latest = useRef(0);
  const reachable = useOnlineStatus();

  const refetch = useCallback(() => {
    if (!userId) {
      latest.current += 1; // a read still on the way for the previous account is now stale
      return;
    }
    const call = ++latest.current;
    walletService.getBalance(userId, 'tricicoin').then((balance) => {
      // The newest read wins; a read for an account no longer on screen is dropped below too.
      if (call !== latest.current) return;
      setCredit({ userId, amount: balance.available });
    }).catch((err) => console.warn('[Driver] Failed to read the TriciCoin balance:', err));
  }, [userId]);

  // m2 B2: a change of account while the home stays focused (sign out → sign in, or the user
  // arriving after the mount). Nothing else re-runs the focus read: useRefreshOnFocus keeps its
  // subscription and only swaps the function. The mount read stays the focus one (one, not two).
  const seenUser = useRef(userId);
  useEffect(() => {
    if (seenUser.current === userId) return;
    seenUser.current = userId;
    refetch();
  }, [refetch, userId]);

  // The focus read (useRefreshOnFocus) covers the mount; this effect only answers a later change
  // of key.
  const seenKey = useRef(refreshKey);
  useEffect(() => {
    if (Object.is(seenKey.current, refreshKey)) return;
    seenKey.current = refreshKey;
    refetch();
  }, [refetch, refreshKey]);

  // R2: back online after being unreachable.
  const wasReachable = useRef(reachable);
  useEffect(() => {
    const before = wasReachable.current;
    wasReachable.current = reachable;
    if (reachable && !before) refetch();
  }, [reachable, refetch]);

  useEffect(() => {
    if (!isOnline) return;
    const interval = setInterval(refetch, 60_000);
    return () => clearInterval(interval);
  }, [refetch, isOnline]);

  useRefreshOnFocus(refetch);

  return credit && credit.userId === userId ? credit.amount : null;
}
