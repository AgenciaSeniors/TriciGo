import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getOnlineStatus, walletService } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/**
 * The balance on the home card (TG-91).
 *
 * It used to start at 0 and keep 0 when the read failed: a rider who opened
 * the app on a Wi-Fi without internet read "Saldo disponible 0 TC" with 4,150
 * TC in the wallet. Now the card shows what is known:
 *   - `live`: read from the server just now;
 *   - `loading`: the read is on its way; `available` is the last balance read
 *     on this phone, if any;
 *   - `cached`: the read failed; `available` is the last balance read on this
 *     phone ("Último saldo conocido");
 *   - `unavailable`: the read failed and this phone never read one ("Sin
 *     datos"). Never a made-up 0.
 */
export interface HomeBalance {
  kind: 'loading' | 'live' | 'cached' | 'unavailable';
  available: number | null;
  anchorUsdCents: number | null;
  readAt: number | null;
}

const LOADING: HomeBalance = { kind: 'loading', available: null, anchorUsdCents: null, readAt: null };

interface StoredBalance {
  available: number;
  anchorUsdCents: number | null;
  readAt?: number | null;
}

type LastBalance = StoredBalance & { readAt: number | null };

const KEY_PREFIX = '@tricigo/last_balance:';
const keyFor = (userId: string) => `${KEY_PREFIX}${userId}`;

/** The last balance read for `userId` on this phone, or null. */
export async function loadLastBalance(userId: string): Promise<LastBalance | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredBalance>;
    if (typeof parsed.available !== 'number' || !Number.isFinite(parsed.available)) return null;
    const anchor = typeof parsed.anchorUsdCents === 'number' && Number.isFinite(parsed.anchorUsdCents)
      ? parsed.anchorUsdCents
      : null;
    const readAt = typeof parsed.readAt === 'number' && Number.isFinite(new Date(parsed.readAt).getTime())
      ? parsed.readAt
      : null;
    return { available: parsed.available, anchorUsdCents: anchor, readAt };
  } catch {
    return null;
  }
}

export async function saveLastBalance(userId: string, balance: StoredBalance): Promise<void> {
  try {
    await AsyncStorage.setItem(keyFor(userId), JSON.stringify({ ...balance, readAt: balance.readAt ?? Date.now() }));
  } catch {
    // Best effort: the card still shows the live balance.
  }
}

/** Goes up on every sign-out: a read that started before it must not store its answer. */
let signOuts = 0;

/** Reads are numbered as they start; the number of the one stored for each account. */
let balanceReads = 0;
const storedRead = new Map<string, number>();

/**
 * A balance read from the server is starting. `save` stores its answer as the last
 * one known, unless the person signed out since or a read that started later was
 * stored: the home card and the TriciCoin tab read at the same time.
 */
export function beginBalanceRead(userId: string): { save: (balance: StoredBalance) => Promise<void> } {
  const read = ++balanceReads;
  const signOutsAtStart = signOuts;
  return {
    async save(balance) {
      if (signOuts !== signOutsAtStart || read < (storedRead.get(userId) ?? 0)) return;
      storedRead.set(userId, read);
      await saveLastBalance(userId, balance);
    },
  };
}

/**
 * Forget every stored balance on this phone: on sign-out the balance does not
 * stay behind, not even one whose read is still on its way.
 */
export async function clearLastBalances(): Promise<void> {
  signOuts += 1;
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(KEY_PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Best effort.
  }
}

/** The home card's balance for `userId`, read again on focus and when the app comes back. */
export function useHomeBalance(userId: string | undefined): HomeBalance {
  const online = useOnlineStatus();
  const [balance, setBalance] = useState<HomeBalance>(LOADING);
  const userRef = useRef(userId);
  userRef.current = userId;

  // Another account starts from nothing; then its stored balance, if any.
  useEffect(() => {
    setBalance(LOADING);
    if (!userId) return;
    let cancelled = false;
    void loadLastBalance(userId).then((stored) => {
      if (cancelled || !stored) return;
      setBalance((cur) => {
        // Already known to be offline: say so now, not after the read times out.
        if (cur.kind === 'loading') return { kind: getOnlineStatus() ? 'loading' : 'cached', ...stored };
        if (cur.kind === 'unavailable') return { kind: 'cached', ...stored };
        return cur;
      });
    });
    return () => { cancelled = true; };
  }, [userId]);

  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const requestedFor = useRef<string | undefined>(undefined);
  const wasOnline = useRef(online);
  // Reads are numbered as they start. Two can be on their way at once (focus and
  // foreground), and the slower one is not always the newer one.
  const reads = useRef({ started: 0, shown: 0 });
  const refresh = useCallback(() => {
    if (!userId) return;
    requestedFor.current = userId;
    if (!getOnlineStatus()) return;
    const read = ++reads.current.started;
    const signOutsAtStart = signOuts;
    const stored = beginBalanceRead(userId);
    // Another account, a sign-out, a closed screen, or a newer balance already shown.
    const outdated = () =>
      !mounted.current
      || userRef.current !== userId
      || signOuts !== signOutsAtStart
      || read < reads.current.shown;
    walletService
      .getBalance(userId)
      .then((b) => {
        if (outdated()) return;
        reads.current.shown = read;
        const fresh = { available: b.available, anchorUsdCents: b.anchorUsdCents, readAt: Date.now() };
        setBalance({ kind: 'live', ...fresh });
        void stored.save(fresh);
      })
      .catch((err) => {
        logger.warn('Failed to load wallet', { error: String(err) });
        if (outdated()) return;
        setBalance((cur) =>
          cur.available === null ? { ...cur, kind: 'unavailable' } : { ...cur, kind: 'cached' },
        );
      });
  }, [userId]);

  useRefreshOnFocus(refresh);
  // The focus subscription is made once: another account on a screen that stays
  // focused reads its balance here. After useRefreshOnFocus, so mount reads once.
  // Signed out, nothing is requested: the same account coming back reads again.
  useEffect(() => {
    if (!userId) requestedFor.current = undefined;
    else if (requestedFor.current !== userId) refresh();
  }, [userId, refresh]);
  useEffect(() => {
    const reconnected = online && !wasOnline.current;
    wasOnline.current = online;
    if (reconnected) refresh();
    if (!online) {
      setBalance((current) => {
        const kind = current.available === null ? 'unavailable' : 'cached';
        return current.kind === kind ? current : { ...current, kind };
      });
    }
  }, [online, refresh]);
  if (!online) return { ...balance, kind: balance.available === null ? 'unavailable' : 'cached' };
  return balance;
}
