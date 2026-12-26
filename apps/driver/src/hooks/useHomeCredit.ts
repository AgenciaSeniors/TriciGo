import { useCallback, useEffect, useRef, useState } from 'react';
import { walletService } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/**
 * What makes the home read the balance again around a trip (TG-110 B2, m3 R1): only what can move
 * the balance. The steps of a ride (accepted … arrived at destination) do not; its charge does (the
 * commission leaves the balance when the trip is completed or disputed after paying), and so does
 * closing its summary. An active trip keeps the key of the ride last closed, so starting one reads
 * nothing; "charged:r1" reads at the charge, and closing r1 turns it into "closed:r1", read at once
 * also when the driver goes offline right after (no minute poll then).
 */
export function homeCreditRefreshKey(
  trip: { id: string; status?: string | null } | null | undefined,
  lastRideId: string | null | undefined,
): string {
  const charged = trip && (trip.status === 'completed' || trip.status === 'disputed');
  return charged ? `charged:${trip.id}` : `closed:${lastRideId ?? ''}`;
}

/**
 * The driver's TriciCoin balance for the home sheet (TG-110 point 2): without credit he cannot
 * accept rides, and the home did not show it. Read when the home gains focus or the app comes back
 * (which covers the mount: one read, not two), when `refreshKey` changes (homeCreditRefreshKey),
 * when the connection comes back (R2: a read that failed offline is not left unanswered) and every
 * minute while online.
 *
 * `amount` is null until the first read answers; a failed read keeps the last value and sets
 * `stale`, so the sheet names it as the last one known. Another account's balance is never shown:
 * a change of account starts again at null.
 */
export function useHomeCredit(
  userId: string | null | undefined, isOnline: boolean, refreshKey: unknown,
): { amount: number | null; stale: boolean } {
  const [credit, setCredit] = useState<{ userId: string; amount: number; stale: boolean } | null>(null);
  const latest = useRef(0);
  const reachable = useOnlineStatus();

  // m3 R1: one read of a user at a time. A read asked while one is on its way waits for it, and one
  // more follows it, so the answer shown is never older than the last ask.
  const inFlight = useRef<{ userId: string; again: boolean } | null>(null);
  const refetch = useCallback(() => {
    if (!userId) {
      latest.current += 1; // a read still on the way for the previous account is now stale
      inFlight.current = null;
      return;
    }
    if (inFlight.current?.userId === userId) {
      inFlight.current.again = true;
      return;
    }
    const call = ++latest.current;
    const slot = { userId, again: false };
    inFlight.current = slot;
    const done = () => {
      if (inFlight.current !== slot) return;
      inFlight.current = null;
      if (slot.again) refetchRef.current();
    };
    walletService.getBalance(userId, 'tricicoin').then((balance) => {
      // The newest read wins; a read for an account no longer on screen is dropped below too.
      if (call === latest.current) setCredit({ userId, amount: balance.available, stale: false });
    }).catch((err) => {
      console.warn('[Driver] Failed to read the TriciCoin balance:', err);
      if (call === latest.current) setCredit((c) => (c && c.userId === userId ? { ...c, stale: true } : c));
    })
      .finally(done);
  }, [userId]);
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;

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

  const own = credit && credit.userId === userId ? credit : null;
  return { amount: own?.amount ?? null, stale: own?.stale ?? false };
}
