'use client';

import { useCallback, useEffect, useRef } from 'react';
import { newRequestId } from '@tricigo/utils';

/** This tab's memory: it outlives leaving the page and reloading it. Where it is not allowed, an id lasts what its window does. */
const tab = {
  get: (key: string) => { try { return sessionStorage.getItem(key); } catch { return null; } },
  set: (key: string, id: string) => { try { sessionStorage.setItem(key, id); } catch { /* not allowed */ } },
  forget: (key: string) => { try { sessionStorage.removeItem(key); } catch { /* not allowed */ } },
};

/**
 * The id that a money window sends its operation with (TG-500). The server does an id once, so pressing the
 * button again after an error never moves the money twice.
 *
 * The window takes a new id when it opens, unless the last one was sent and the server never said that it was
 * used: an answer got lost, or the page was reloaded while it waited. That one may be done, so it is sent again.
 *
 * `what` tells the windows apart: a kind of operation, and whose wallet when the window is for one person.
 */
export function useOncePerWindow(open: boolean, what: string) {
  const key = `tricigo-money:${what}`;
  const requestId = useRef('');

  useEffect(() => {
    if (open) requestId.current = tab.get(key) ?? newRequestId();
  }, [open, key]);

  return useCallback(async <T,>(send: (requestId: string) => Promise<T>): Promise<T> => {
    // Before it leaves: the page can be reloaded while it waits.
    tab.set(key, requestId.current);
    try {
      const answer = await send(requestId.current);
      tab.forget(key);
      return answer;
    } catch (err) {
      if ((err as { details?: unknown }).details === 'money_key_reused') tab.forget(key);
      throw err;
    }
  }, [key]);
}
