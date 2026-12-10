// ============================================================
// TriciGo — what the gift screen of both apps reads: the balance the
// gift comes from and the user's own code to receive gifts.
//
// Both are null until a read succeeds: unknown, never 0 or empty. Each one
// loads and fails on its own, so a failed code never hides the balance.
//
// Opened from a deep link, the screen can load before the app has a usable
// session (the signed-in user is restored from the offline cache). Those
// requests go out as `anon`: RLS hides the wallet row and
// walletService.getBalance reads "no row" as 0, without any error. So the
// session is checked first, and no session is a failed load.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { authService, referralService, walletService } from '@tricigo/api';
import { logger } from '@tricigo/utils';

interface GiftRead<T> {
  /** The last value read; null until a read succeeds. */
  value: T | null;
  /** The last read failed. */
  failed: boolean;
}

const unread = { value: null, failed: false };

async function requireSession(): Promise<void> {
  if (!(await authService.getSession())) throw new Error('no session');
}

export function useGiftWallet(userId: string | undefined, accountType: 'customer_cash' | 'tricicoin') {
  const [balance, setBalance] = useState<GiftRead<number>>(unread);
  const [code, setCode] = useState<GiftRead<string>>(unread);
  // Only the latest load applies: a slow older one cannot overwrite it.
  const lastLoad = useRef(0);

  const reload = useCallback(async () => {
    if (!userId) return;
    const load = ++lastLoad.current;
    setBalance((b) => ({ ...b, failed: false }));
    setCode((c) => ({ ...c, failed: false }));
    const session = requireSession();
    const [balanceRead, codeRead] = await Promise.allSettled([
      session.then(() => walletService.getBalance(userId, accountType)),
      session.then(() => referralService.getOrCreateReferralCode(userId)),
    ]);
    if (load !== lastLoad.current) return;

    if (balanceRead.status === 'fulfilled') {
      setBalance({ value: balanceRead.value.available, failed: false });
    } else {
      logger.warn('[Gift] Failed to load the balance', { error: String(balanceRead.reason) });
      setBalance((b) => ({ ...b, failed: true }));
    }
    if (codeRead.status === 'fulfilled' && codeRead.value) {
      setCode({ value: codeRead.value, failed: false });
    } else {
      logger.warn('[Gift] Failed to load the gift code', {
        error: codeRead.status === 'rejected' ? String(codeRead.reason) : 'empty code',
      });
      setCode((c) => ({ ...c, failed: true }));
    }
  }, [userId, accountType]);

  useEffect(() => {
    setBalance(unread);
    setCode(unread);
    void reload();
    // Leaving the screen, or another user: whatever is still loading is stale.
    return () => { lastLoad.current++; };
  }, [reload]);

  return { balance, code, reload };
}
