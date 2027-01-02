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
  /** Reads it again after something the person did, and says what came of it. An answer on its way is from before that: it is dropped. */
  reload: () => Promise<ReadOutcome>;
  /** Reads it again on its own. An answer on its way still counts if it comes first. */
  again: () => void;
  /** What this page just saved. An answer still on its way is older, so it is dropped; with nothing shown yet, it is read again. */
  change: (next: (now: T) => T) => void;
}

/**
 * What an account page reads from the server (TG-17): not here yet, failed or
 * here. An older answer never takes the place of a newer one, and only the ones of its account count: `owner` is
 * the signed-in account, and with another one the previous data is gone at
 * once. A failed read runs again when the connection or the tab comes back;
 * with `refresh`, a good one too, quietly: a failure then keeps what shows.
 * 'tab' leaves out the focus of the window, for what is on every page.
 */
export function useRead<T>(owner: string | null, read: (owner: string) => Promise<T>, { refresh = false }: { refresh?: boolean | 'tab' } = {}): Read<T> {
  const [state, setState] = useState<State<T>>({ owner: null, failed: false, busy: true });
  /** Every read takes a number. An answer up to `settled` no longer counts: a newer one is on the page, or something the person did. */
  const asked = useRef(0);
  const settled = useRef(0);
  const waiting = useRef(new Set<number>());
  /** There is something on the page, known before the next render. */
  const shown = useRef(false);
  const latest = useRef(read);
  latest.current = read;
  /** The answers on their way, if any, no longer count. */
  const drop = useCallback(() => { settled.current = asked.current; waiting.current.clear(); }, []);

  const ask = useCallback(async (): Promise<ReadOutcome> => {
    if (!owner) return 'dropped';
    const mine = ++asked.current;
    waiting.current.add(mine);
    setState((prev) => (prev.owner === owner ? { ...prev, busy: true } : { owner, failed: false, busy: true }));
    try {
      const data = await latest.current(owner);
      if (mine <= settled.current) return 'dropped';
      settled.current = mine;
      // The older ones have nothing to add. A newer one still does.
      for (const one of waiting.current) if (one <= mine) waiting.current.delete(one);
      shown.current = true;
      setState({ owner, data, failed: false, busy: waiting.current.size > 0 });
      return 'shown';
    } catch (err) {
      if (mine <= settled.current) return 'dropped';
      waiting.current.delete(mine);
      console.error('Could not read the page:', err);
      // Another one may still bring it.
      if (waiting.current.size > 0) return 'dropped';
      setState((prev) => ({ ...prev, failed: true, busy: false }));
      return 'failed';
    }
  }, [owner]);

  const reload = useCallback(() => { drop(); return ask(); }, [drop, ask]);
  // On a slow line the page would never see an answer if each look dropped the one before.
  const again = useCallback(() => { void ask(); }, [ask]);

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
  const busy = mine ? state.busy : true;
  useReadAgain(again, failed || refresh !== false);
  // Two windows side by side: the tab was visible all along, and only the focus says that the person is back.
  useEffect(() => {
    if (refresh !== true) return;
    const back = () => { if (document.visibilityState !== 'hidden') again(); };
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [refresh, again]);
  return { data, failed, stale, busy, reload, again, change };
}

/**
 * Reads it again every `ms` while the tab is in front; null stops it. The clock starts with the last answer, so there is
 * one read on its way and not a queue of them on a slow line. Every page that reads on its own uses this.
 */
export function useReadEvery({ busy, again }: Pick<Read<unknown>, 'busy' | 'again'>, ms: number | null): void {
  useEffect(() => {
    if (ms === null || busy) return;
    const timer = setInterval(() => { if (document.visibilityState !== 'hidden') again(); }, ms);
    return () => clearInterval(timer);
  }, [ms, busy, again]);
}
