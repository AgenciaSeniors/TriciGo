'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useReadAgain } from '@/hooks/useReadAgain';

interface State<T> {
  owner: string | null;
  data?: T;
  failed: boolean;
  busy: boolean;
}

/** 'dropped': something newer decided what shows. */
export type ReadOutcome = 'shown' | 'failed' | 'dropped';

export interface Read<T> {
  /** What the server answered. undefined: nothing to show yet. */
  data: T | undefined;
  /** It could not be read and there is nothing to show: never an empty list. */
  failed: boolean;
  /** What shows is the last one known: the newest read of it failed. */
  stale: boolean;
  /** A read is on its way. */
  busy: boolean;
  /** Reads it again, and says what came of it. */
  reload: () => Promise<ReadOutcome>;
  /** What this page just saved. An answer still on its way is older, so it is dropped; with nothing shown yet, it is read again. */
  change: (next: (now: T) => T) => void;
}

/**
 * What an account page reads from the server (TG-17): not here yet, failed or
 * here. Only the newest answer counts, and only for its account: `owner` is
 * the signed-in account, and with another one the previous data is gone at
 * once. A failed read runs again when the connection or the tab comes back;
 * with `refresh`, a good one too, quietly: a failure then keeps what shows.
 * 'tab' leaves out the focus of the window, for what is on every page.
 */
export function useRead<T>(owner: string | null, read: (owner: string) => Promise<T>, { refresh = false }: { refresh?: boolean | 'tab' } = {}): Read<T> {
  const [state, setState] = useState<State<T>>({ owner: null, failed: false, busy: true });
  const generation = useRef(0);
  /** There is something on the page, known before the next render. */
  const shown = useRef(false);
  const latest = useRef(read);
  latest.current = read;
  /** The answer on its way, if any, no longer counts. */
  const drop = useCallback(() => { generation.current++; }, []);

  const reload = useCallback(async (): Promise<ReadOutcome> => {
    if (!owner) return 'dropped';
    const mine = ++generation.current;
    setState((prev) => (prev.owner === owner ? { ...prev, busy: true } : { owner, failed: false, busy: true }));
    try {
      const data = await latest.current(owner);
      if (mine !== generation.current) return 'dropped';
      shown.current = true;
      setState({ owner, data, failed: false, busy: false });
      return 'shown';
    } catch (err) {
      if (mine !== generation.current) return 'dropped';
      console.error('Could not read the page:', err);
      setState((prev) => ({ ...prev, failed: true, busy: false }));
      return 'failed';
    }
  }, [owner]);

  useEffect(() => {
    shown.current = false;
    void reload();
    return drop;
  }, [reload, drop]);

  const change = useCallback((next: (now: T) => T) => {
    // Nothing to change yet: dropping the read would leave the page loading for ever.
    if (!shown.current) { void reload(); return; }
    drop();
    setState((prev) => (prev.data === undefined ? prev : { ...prev, data: next(prev.data), busy: false }));
  }, [drop, reload]);

  const mine = state.owner === owner;
  const data = mine ? state.data : undefined;
  const failed = mine && state.failed && data === undefined;
  const stale = mine && state.failed && data !== undefined;
  useReadAgain(reload, failed || refresh !== false);
  // Two windows side by side: the tab was visible all along, and only the focus says that the person is back.
  useEffect(() => {
    if (refresh !== true) return;
    const again = () => { if (document.visibilityState !== 'hidden') void reload(); };
    window.addEventListener('focus', again);
    return () => window.removeEventListener('focus', again);
  }, [refresh, reload]);
  return { data, failed, stale, busy: mine ? state.busy : true, reload, change };
}

/**
 * Reads it again every `ms` while the tab is in front; null stops it. Every reload drops the answer that was coming, so
 * the clock starts with the last one: on a line slower than the clock the page still gets each. Every page that reads on
 * its own uses this, once for each thing it reads.
 */
export function useReadEvery({ busy, reload }: Pick<Read<unknown>, 'busy' | 'reload'>, ms: number | null): void {
  useEffect(() => {
    if (ms === null || busy) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') void reload(); }, ms);
    return () => clearInterval(timer);
  }, [ms, busy, reload]);
}
