'use client';

import { useCallback, useEffect, useRef } from 'react';
import { MONEY_NO_ANSWER } from '@tricigo/api/services/admin';
import { newRequestId } from '@tricigo/utils';

/**
 * Sends what a money window does with one id for as long as the window is open (TG-500). The server does an
 * id once, so pressing the button again after an error never moves the money twice.
 *
 * Another opening is another id, except after a send that got no answer: that one may be done, and what
 * comes next has to go with its id until the server says so.
 */
export function useOncePerWindow(open: boolean) {
  const requestId = useRef('');
  const unanswered = useRef(false);

  useEffect(() => {
    if (open && !unanswered.current) requestId.current = newRequestId();
  }, [open]);

  return useCallback(async <T,>(send: (requestId: string) => Promise<T>): Promise<T> => {
    try {
      const answer = await send(requestId.current);
      unanswered.current = false;
      return answer;
    } catch (err) {
      const { code, details } = err as { code?: unknown; details?: unknown };
      if (code === MONEY_NO_ANSWER) unanswered.current = true;
      if (details === 'money_key_reused') unanswered.current = false;
      throw err;
    }
  }, []);
}
