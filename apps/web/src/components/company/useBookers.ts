import { useCallback, useRef, useState } from 'react';
import { businessService } from '@tricigo/api';
import { useRead } from '@/lib/useRead';

/**
 * Who may ask for the shipments of a business (TG-444, 00843), and the change
 * of it. What shows is what was last asked; if it could not be saved it goes
 * back, and the server is read, now and when the connection comes back: a lost
 * answer may have been a yes.
 */
export function useBookers(accountId: string | null) {
  const { data, failed, busy, reload, change } = useRead(accountId, businessService.getBookers, { refresh: true });
  /** Whose permission could not be changed, last. */
  const [refused, setRefused] = useState<string | null>(null);
  /** What was last asked for each person whose write is on its way: one at a time, in order. */
  const wanted = useRef(new Map<string, boolean>());

  const show = useCallback((userId: string, allowed: boolean) => {
    change((now) => now && [...now.filter((id) => id !== userId), ...(allowed ? [userId] : [])]);
  }, [change]);

  const allow = useCallback(async (userId: string, allowed: boolean) => {
    if (!accountId) return;
    setRefused(null);
    show(userId, allowed);
    const waiting = wanted.current.has(userId);
    wanted.current.set(userId, allowed);
    if (waiting) return;
    let saved = !allowed;
    try {
      while (wanted.current.get(userId) !== saved) {
        const next = wanted.current.get(userId)!;
        await businessService.setCanBook(accountId, userId, next);
        saved = next;
      }
      // Also over a list that was read while this was on its way.
      show(userId, saved);
      wanted.current.delete(userId);
    } catch (err) {
      console.error('Permission not changed:', err);
      wanted.current.delete(userId);
      show(userId, saved);
      setRefused(userId);
      void reload();
    }
  }, [accountId, show, reload]);

  return { list: data, failed, busy, reload, allow, refused };
}
