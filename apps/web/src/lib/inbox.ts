import { useEffect } from 'react';
import { notificationService } from '@tricigo/api';
import type { AppNotification } from '@tricigo/types';
import { useRead } from './useRead';

type Listener = (notification: AppNotification) => void;
const live = new Map<string, { listeners: Set<Listener>; stop: () => void }>();

/**
 * What arrives in the inbox of an account, live. The bell of the header and
 * /notifications share one channel (TG-17): the client gives a second one with
 * the same name the first one, which was already joined, so the page never
 * heard anything, and leaving the page silenced the bell too.
 */
export function onNotification(userId: string, listener: Listener): () => void {
  let inbox = live.get(userId);
  if (!inbox) {
    const listeners = new Set<Listener>();
    const channel = notificationService.subscribeToNotifications(userId, (notification) => listeners.forEach((tell) => tell(notification)));
    inbox = { listeners, stop: () => { void channel?.unsubscribe?.(); } };
    live.set(userId, inbox);
  }
  const { listeners, stop } = inbox;
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    live.delete(userId);
    stop();
  };
}

const counters = new Set<() => void>();

/** Something was read: every count on the page is read again. */
export function inboxRead(): void {
  counters.forEach((again) => again());
}

/** How many notifications an account has not read. undefined until it is known, and when it could not be read. */
export function useUnreadCount(userId: string | null): number | undefined {
  const { data, reload } = useRead(userId, (id) => notificationService.getUnreadCount(id), { refresh: 'tab' });
  useEffect(() => {
    if (!userId) return;
    counters.add(reload);
    const stop = onNotification(userId, reload);
    return () => { counters.delete(reload); stop(); };
  }, [userId, reload]);
  return data;
}
