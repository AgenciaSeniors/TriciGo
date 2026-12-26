'use client';

// ============================================================
// The rider's wallet on /wallet: balance, history and the month (TG-454, TG-122).
//
// The page kept a balance of 0 until a read answered, so a first read that
// failed said "0 TriciCoin" as fact, and coming back to the tab brought the
// balance without its history. Here:
//
// - `balance` is null until the server confirms one. A failed read never makes
//   a number: it leaves what this account had, or nothing.
// - A read that hangs never blocks the next one. When the network drops, a read
//   lives for up to 30 s, and the person is back before. Each gesture (the tab
//   coming back, "Reintentar") starts its own read; an answer never replaces the
//   one of a read that started later. After a credited payment, the reads from
//   before it say nothing any more. An old answer that comes after a newer read
//   failed is shown as the last balance known, not as the one of now.
// - The balance and the history are read together, and neither waits for the
//   other to be read again.
// - Everything belongs to one account. The page mounts one of these per account,
//   and an answer that comes after it is gone is dropped.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { walletService, paymentService } from '@tricigo/api';
import type {
  MonthRideValue,
  PaymentProviderConfig,
  WalletMovement,
  WalletMovementCursor,
  WalletMovementFilter,
} from '@tricigo/types';

const PAGE_SIZE = 20;
/** Coming back to the tab fires two or three events, and a double tap is two: one gesture, one read. */
const SAME_GESTURE_MS = 1000;
/** The most rows one read returns (WALLET_MOVEMENTS_MAX_PAGE, 00778). */
const MAX_ROWS = 1000;
/** The most pages one read of the history asks for (see readMovements). */
const MAX_PAGES = 6;

export type WebWalletBalance = Awaited<ReturnType<typeof walletService.getBalance>>;

export interface WebWalletHistory {
  filter: WalletMovementFilter;
  items: WalletMovement[];
  next: WalletMovementCursor | null;
  /** 'loading' only while there is nothing to show for this filter. */
  status: 'loading' | 'ready' | 'failed';
  loadingMore: boolean;
  /** "Cargar más" did not answer: the button stays and says so. */
  moreFailed: boolean;
  /** The server cannot filter (00778 not there): only "Todos" works. */
  filtersOff: boolean;
}

interface WalletState {
  balance: WebWalletBalance | null;
  accountId: string | null;
  /** The newest read of the balance that ended failed. With a balance, it is the last one known. */
  failed: boolean;
  provider: PaymentProviderConfig | null;
  /** The payment provider could not be read, and none is known: nothing can be bought (TG-464). */
  providerFailed: boolean;
  month: MonthRideValue | null;
  history: WebWalletHistory;
}

export interface WebWallet extends WalletState {
  /** Nothing known yet about this account and a read is on its way. */
  loading: boolean;
  /** Read everything again. `credited`: a payment just came in, so what was asked before it is old. */
  reload: (options?: { credited?: boolean }) => void;
  /** "Reintentar" of the history: reads it now, whatever the balance is doing. */
  retryHistory: () => void;
  /** "Reintentar" of the purchase card. */
  retryProvider: () => void;
  setFilter: (filter: WalletMovementFilter) => void;
  loadMore: () => void;
}

const EMPTY_HISTORY: WebWalletHistory = {
  filter: 'all', items: [], next: null, status: 'loading', loadingMore: false, moreFailed: false, filtersOff: false,
};

const EMPTY_WALLET: WalletState = {
  balance: null, accountId: null, failed: false, provider: null, providerFailed: false, month: null, history: EMPTY_HISTORY,
};

function errorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}

/** `items` and the ones of `more` that it does not have. */
function withNew(items: WalletMovement[], more: WalletMovement[]): WalletMovement[] {
  const known = new Set(items.map((m) => m.transaction_id));
  return [...items, ...more.filter((m) => !known.has(m.transaction_id))];
}

/**
 * Movements from `cursor` on, at least `wanted` of them if there are. Without 00778 a page can hold
 * only movements of 0, which are not listed, and say that more follow: it goes on to the next page,
 * MAX_PAGES at most. What it returns can still be empty with a `next`: that is not an empty history.
 */
async function readMovements(
  query: { accountId: string; filter: WalletMovementFilter; limit: number },
  cursor: WalletMovementCursor | null,
  wanted: number,
  current: () => boolean,
) {
  let page = await walletService.getMovements({ ...query, cursor });
  let items = page.items;
  for (let read = 1; read < MAX_PAGES && items.length < wanted && page.next && current(); read++) {
    page = await walletService.getMovements({ ...query, cursor: page.next });
    items = withNew(items, page.items);
  }
  return { ...page, items };
}

interface Reader extends Pick<WebWallet, 'reload' | 'retryHistory' | 'retryProvider' | 'setFilter' | 'loadMore'> {
  stop: () => void;
}

/** The reads of ONE account. `publish` gets the whole state each time it changes. */
function startReader(userId: string, publish: (state: WalletState) => void, onRead: () => void): Reader {
  let state = EMPTY_WALLET;
  let stopped = false;
  /** The wallet reads so far: they are numbered, because they overlap. */
  let started = 0;
  let startedAt = 0;
  /** The newest one is still on its way. */
  let running = false;
  /** Asked again in the same second as the newest one: if that one fails, read once more. */
  let askedAgain = false;
  /** The newest read whose answer is on screen, of the balance and of what goes with it. */
  const shown = { balance: 0, provider: 0, month: 0 };
  /** The newest read of the balance that failed. */
  let failedRead = 0;
  let providerReads = 0;
  let historySeq = 0;
  /** The history is being read from the top. */
  let historyReading = false;
  /** "Cargar más" was pressed during that read: its page starts where the new list ends. */
  let moreWanted = false;

  const set = (patch: Partial<WalletState>) => {
    if (stopped) return;
    state = { ...state, ...patch };
    publish(state);
  };
  const setHistory = (patch: Partial<WebWalletHistory>) => set({ history: { ...state.history, ...patch } });
  /** The answer of read `n`, unless a later read already said this. */
  const answer = (what: keyof typeof shown, n: number, patch: Partial<WalletState>): boolean => {
    if (stopped || n < shown[what]) return false;
    shown[what] = n;
    set(patch);
    return true;
  };

  /** The history from the top, as many rows as are on screen: a refresh never cuts the list. */
  async function readHistory(): Promise<void> {
    const accountId = state.accountId;
    if (!accountId || stopped) return;
    const seq = ++historySeq;
    const { filter, items, loadingMore } = state.history;
    // A page on its way is dropped by this read, so this one covers it.
    const limit = Math.min(Math.max(PAGE_SIZE, items.length + (loadingMore ? PAGE_SIZE : 0)), MAX_ROWS);
    historyReading = true;
    moreWanted = false;
    if (items.length === 0) setHistory({ status: 'loading' });
    try {
      const current = () => !stopped && seq === historySeq;
      const page = await readMovements({ accountId, filter, limit }, null, Math.max(1, items.length), current);
      if (!current()) return;
      historyReading = false;
      setHistory({
        items: page.items, next: page.next, status: 'ready', loadingMore: false, moreFailed: false, filtersOff: page.degraded,
      });
      if (moreWanted) loadMore();
    } catch (err) {
      if (stopped || seq !== historySeq) return;
      historyReading = false;
      if (filter !== 'all' && errorCode(err) === 'WALLET_FILTER_UNAVAILABLE') {
        setHistory({ ...EMPTY_HISTORY, filtersOff: true });
        await readHistory();
        return;
      }
      console.error('Failed to load wallet movements:', err);
      setHistory({ status: 'failed', loadingMore: false });
    }
  }

  function loadMore(): void {
    const { filter, next, loadingMore } = state.history;
    if (historyReading) {
      if (!next) return;
      moreWanted = true;
      setHistory({ loadingMore: true, moreFailed: false });
      return;
    }
    if (!state.accountId || !next || loadingMore) return;
    const seq = historySeq;
    const current = () => !stopped && seq === historySeq;
    setHistory({ loadingMore: true, moreFailed: false });
    readMovements({ accountId: state.accountId, filter, limit: PAGE_SIZE }, next, 1, current)
      .then((page) => {
        if (!current()) return;
        setHistory({ items: withNew(state.history.items, page.items), next: page.next, loadingMore: false });
      })
      .catch((err) => {
        if (stopped || seq !== historySeq) return;
        // The server changed the reader between two pages: start over.
        if (errorCode(err) === 'WALLET_HISTORY_RESTART') { void readHistory(); return; }
        console.error('Failed to load more movements:', err);
        setHistory({ loadingMore: false, moreFailed: true });
      });
  }

  /** A refresh that fails keeps the provider already read: the server refuses one that was turned off. */
  function readProvider(): void {
    const n = ++providerReads;
    if (state.providerFailed) set({ providerFailed: false });
    paymentService.getActivePaymentProvider()
      .then((name) => paymentService.getPaymentProviderConfig(name))
      .then((provider) => answer('provider', n, { provider, providerFailed: false }))
      .catch((err) => {
        console.error('Failed to load the payment provider:', err);
        if (n === providerReads && !state.provider) set({ providerFailed: true });
      });
  }

  async function readWallet(): Promise<void> {
    const n = ++started;
    startedAt = performance.now();
    running = true;
    askedAgain = false;
    // "Reintentar" goes from the error straight to loading.
    if (!state.balance && state.failed) set({ failed: false });
    onRead();
    // Neither decides the balance: without the provider the purchase card says so,
    // and without the month its card is not shown.
    readProvider();
    void walletService.getMonthRideValue()
      .then((month) => answer('month', n, { month }))
      .catch((err) => console.error('Failed to load the rides of the month:', err));

    const known = state.accountId;
    if (known) void readHistory();
    try {
      if (!known) await walletService.ensureAccount(userId);
      if (stopped) return;
      const [balance, account] = await Promise.all([
        walletService.getBalance(userId),
        walletService.getAccount(userId),
      ]);
      // getBalance answers 0 when it finds no row (a session that ended, another
      // account): without the account, that 0 is not a balance.
      if (!account) throw new Error('The wallet account could not be read');
      if (n === started) running = false;
      if (answer('balance', n, { balance, accountId: account.id, failed: n < failedRead }) && !known) void readHistory();
    } catch (err) {
      console.error('Failed to load wallet:', err);
      failedRead = Math.max(failedRead, n);
      // A read that started later decides, whether it answered or is on its way.
      if (stopped || n !== started) return;
      running = false;
      if (askedAgain) void readWallet();
      else set({ failed: true });
    }
  }

  const reload: WebWallet['reload'] = (options) => {
    if (stopped) return;
    if (options?.credited) {
      shown.balance = started + 1;
    } else if (running && performance.now() - startedAt < SAME_GESTURE_MS) {
      askedAgain = true;
      return;
    }
    void readWallet();
  };

  return {
    reload,
    retryHistory: () => { void (state.failed ? readWallet() : readHistory()); },
    retryProvider: readProvider,
    setFilter: (filter) => {
      if (filter === state.history.filter) return;
      setHistory({ ...EMPTY_HISTORY, filter, filtersOff: state.history.filtersOff });
      void readHistory();
    },
    loadMore,
    stop: () => { stopped = true; },
  };
}

/**
 * `onRead` runs with each read of the wallet (the page reads the exchange rate then: it is
 * optional and never holds the balance).
 */
export function useWebWallet(userId: string, onRead: () => void): WebWallet {
  const [state, setState] = useState<WalletState>(EMPTY_WALLET);
  const reader = useRef<Reader | null>(null);
  const latestOnRead = useRef(onRead);
  useEffect(() => { latestOnRead.current = onRead; }, [onRead]);

  useEffect(() => {
    const mine = startReader(userId, setState, () => latestOnRead.current());
    reader.current = mine;
    mine.reload();
    // The balance may have changed in the app or in another tab.
    const comeBack = () => { if (!document.hidden) mine.reload(); };
    document.addEventListener('visibilitychange', comeBack);
    window.addEventListener('focus', comeBack);
    window.addEventListener('online', comeBack);
    return () => {
      mine.stop();
      reader.current = null;
      document.removeEventListener('visibilitychange', comeBack);
      window.removeEventListener('focus', comeBack);
      window.removeEventListener('online', comeBack);
    };
  }, [userId]);

  const reload = useCallback<WebWallet['reload']>((options) => reader.current?.reload(options), []);
  const retryHistory = useCallback<WebWallet['retryHistory']>(() => reader.current?.retryHistory(), []);
  const retryProvider = useCallback<WebWallet['retryProvider']>(() => reader.current?.retryProvider(), []);
  const setFilter = useCallback<WebWallet['setFilter']>((filter) => reader.current?.setFilter(filter), []);
  const loadMore = useCallback<WebWallet['loadMore']>(() => reader.current?.loadMore(), []);

  return { ...state, loading: !state.balance && !state.failed, reload, retryHistory, retryProvider, setFilter, loadMore };
}
