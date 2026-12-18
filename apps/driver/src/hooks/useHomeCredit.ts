import { useCallback, useEffect, useRef, useState } from 'react';
import { walletService } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

/**
 * The driver's TriciCoin balance for the home sheet (TG-110 point 2): without credit he cannot
 * accept rides, and the home did not show it. Read on mount, when the home gains focus or the app
 * comes back (a recharge in the Wallet tab), when `refreshKey` changes (a trip closed: its
 * commission came out of the balance) and every minute while online.
 *
 * null until the first read answers; a failed read keeps the last value. Another account's
 * balance is never shown: a change of account starts again at null.
 */
export function useHomeCredit(userId: string | null | undefined, isOnline: boolean, refreshKey: unknown): number | null {
  const [credit, setCredit] = useState<{ userId: string; amount: number } | null>(null);
  const latest = useRef(0);

  const refetch = useCallback(() => {
    if (!userId) return;
    const call = ++latest.current;
    walletService.getBalance(userId, 'tricicoin').then((balance) => {
      if (call !== latest.current) return;
      setCredit({ userId, amount: balance.available });
    }).catch((err) => console.warn('[Driver] Failed to read the TriciCoin balance:', err));
  }, [userId]);

  useEffect(() => {
    refetch();
  }, [refetch, refreshKey]);

  useEffect(() => {
    if (!isOnline) return;
    const interval = setInterval(refetch, 60_000);
    return () => clearInterval(interval);
  }, [refetch, isOnline]);

  useRefreshOnFocus(refetch);

  return credit && credit.userId === userId ? credit.amount : null;
}
