'use client';

import { useCallback, useEffect, useRef } from 'react';
import { newRequestId } from '@tricigo/utils';

/** This tab's memory: it outlives leaving the page and reloading it. Where it is not allowed, an id lasts what its window does. */
const tab = {
  get: (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } },
  set: (key: string, id: string) => { try { sessionStorage.setItem(key, id); } catch { /* not allowed */ } },
  forget: (key: string) => { try { sessionStorage.removeItem(key); } catch { /* not allowed */ } },
};

/** The window that is open now for each operation. The three pages share it: a person has two records with this window. */
const openNow = new Map<string, symbol>();

/**
 * The id that a money window sends its operation with (TG-500). The server does an id once, so pressing the
 * button again after an error never moves the money twice.
 *
 * The window takes a new id when it opens, unless the last one was sent and no window heard that it was used:
 * an answer got lost, or came back when the window that sent it was gone. That one may be done, so it is sent again.
 *
 * Only the window that is open forgets the id. An answer of an older one says nothing about what this one has
 * sent, even with the same id: without it, leaving again before this one's answer would move the money twice.
 *
 * `what` tells the windows apart: a kind of operation, and whose wallet when the window is for one person.
 */
export function useOncePerWindow(open: boolean, what: string) {
  const key = `tricigo-money:${what}`;
  const attempt = useRef({ id: '', from: Symbol('closed') });

  useEffect(() => {
    if (!open) return;
    const from = Symbol(key);
    attempt.current = { id: tab.get(key) ?? newRequestId(), from };
    openNow.set(key, from);
    return () => { openNow.delete(key); };
  }, [open, key]);

  return useCallback(async <T,>(send: (requestId: string) => Promise<T>): Promise<T> => {
    const { id, from } = attempt.current;
    const forget = () => { if (openNow.get(key) === from) tab.forget(key); };
    // Before it leaves: the page can be reloaded while it waits.
    tab.set(key, id);
    try {
      const answer = await send(id);
      forget();
      return answer;
    } catch (err) {
      if ((err as { details?: unknown }).details === 'money_key_reused') forget();
      throw err;
    }
  }, [key]);
}
