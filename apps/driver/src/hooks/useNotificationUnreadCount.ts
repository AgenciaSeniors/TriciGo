import { useEffect } from 'react';
import type { AppNotification } from '@tricigo/types';
import { notificationService } from '@tricigo/api';
import { startUnreadCountRequest, useNotificationStore } from '@/stores/notification.store';

/** Waits before asking the count again after a failed one; after the last, the next notice or visit asks. */
const RETRY_DELAYS_MS = [2_000, 4_000, 8_000, 16_000, 30_000];

/**
 * Keep the home bell current without letting late responses overwrite newer totals.
 *
 * A notification that arrives shows on the bell at once (once per id, so a repeated delivery does
 * not count twice, nor a late one of a notification the total already counts) and a new count then
 * confirms the total. Counts started before it are stale and
 * dropped by the store. A failed count keeps what the bell shows and asks again a few times, so a
 * lost answer neither hides the notification nor leaves the total wrong for long.
 */
export function useNotificationUnreadCount(userId: string | undefined, enabled: boolean): void {
  const setUnreadCount = useNotificationStore((s) => s.setUnreadCount);
  const incrementUnread = useNotificationStore((s) => s.incrementUnread);

  useEffect(() => {
    if (!userId || !enabled) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let latestCount = 0;
    const counted = new Set<string>();

    const refreshCount = async () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      const mine = ++latestCount;
      const request = startUnreadCountRequest();
      try {
        const { count, ids } = await notificationService.getUnreadSnapshot(userId);
        if (cancelled) return;
        failures = 0;
        setUnreadCount(count, request, ids);
      } catch (err) {
        console.warn('[Notif] Failed to load unread count:', err);
        // Only the newest count retries: an older one failing after it started says nothing new.
        if (cancelled || mine !== latestCount || failures >= RETRY_DELAYS_MS.length) return;
        const delay = RETRY_DELAYS_MS[failures]!;
        failures += 1;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void refreshCount();
        }, delay);
      }
    };

    const subscription = notificationService.subscribeToNotifications(
      userId,
      (notification: AppNotification | undefined) => {
        if (cancelled) return;
        const id = notification?.id;
        if (id) {
          // Repeated, or late after a count that already had it (review v5, R1): the total has it.
          if (counted.has(id) || useNotificationStore.getState().unreadCountedIds.includes(id)) return;
          counted.add(id);
        }
        if (notification?.read !== true) incrementUnread(id);
        failures = 0;
        void refreshCount();
      },
    );
    void refreshCount();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      subscription?.unsubscribe();
    };
  }, [userId, enabled, setUnreadCount, incrementUnread]);
}
