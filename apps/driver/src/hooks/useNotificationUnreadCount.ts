import { useEffect } from 'react';
import type { AppNotification } from '@tricigo/types';
import { notificationService } from '@tricigo/api';
import { getDriverUnreadSnapshot } from '@/services/unreadSnapshot';
import { useAuthStore } from '@/stores/auth.store';
import { alreadyCounted, startUnreadCountRequest, useNotificationStore } from '@/stores/notification.store';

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
  // The bell follows the session: while another account's row still loads, the user left in the
  // auth store is the previous account and binds nothing (TG-164, B2). A new generation of the
  // same account (A → B pending → A) subscribes again and asks the count again.
  const sessionUserId = useAuthStore((s) => s.sessionUserId);
  const sessionGeneration = useAuthStore((s) => s.sessionGeneration);
  const ownsSession = sessionUserId === undefined || sessionUserId === userId;

  useEffect(() => {
    if (!userId || !enabled || !ownsSession) return;
    // Another account's history never decides this one's bell; the same account keeps it.
    useNotificationStore.getState().bindOwner(userId);
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;
    let latestCount = 0;
    // Every id this subscription delivered, for as long as it lives: the store forgets ids past
    // its window (200 counted + 1,000 evicted), and a repeat of one read since must still add
    // nothing while the recount is pending (review cycle 2, R2). Only repeats are dropped, never a
    // new id. It is this account's: an emptied inbox (sign-out, another account) starts it over.
    const delivered = new Set<string>();
    let deliveredSession = useNotificationStore.getState().ownerSession;

    const refreshCount = async () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      const mine = ++latestCount;
      const request = startUnreadCountRequest(userId);
      try {
        const snapshot = await getDriverUnreadSnapshot(userId);
        if (cancelled) return;
        failures = 0;
        setUnreadCount(snapshot.count, request, snapshot);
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
        const { ownerSession } = useNotificationStore.getState();
        if (ownerSession !== deliveredSession) {
          delivered.clear();
          deliveredSession = ownerSession;
        }
        if (notification?.id) {
          if (delivered.has(notification.id)) return;
          delivered.add(notification.id);
          if (alreadyCounted(notification, userId)) return;
        }
        if (notification?.read !== true) incrementUnread(notification, userId);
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
  }, [userId, enabled, ownsSession, sessionGeneration, setUnreadCount, incrementUnread]);
}
