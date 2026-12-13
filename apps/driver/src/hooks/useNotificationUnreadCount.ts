import { useEffect } from 'react';
import { notificationService } from '@tricigo/api';
import { useNotificationStore } from '@/stores/notification.store';

/** Keep the home bell current without letting late responses overwrite newer totals. */
export function useNotificationUnreadCount(userId: string | undefined, enabled: boolean): void {
  const setUnreadCount = useNotificationStore((s) => s.setUnreadCount);

  useEffect(() => {
    if (!userId || !enabled) return;
    let cancelled = false;
    let nextRequest = 0;
    let latestAppliedRequest = 0;
    const refreshCount = async () => {
      const request = ++nextRequest;
      const generation = useNotificationStore.getState().unreadGeneration;
      try {
        const count = await notificationService.getUnreadCount(userId);
        if (!cancelled && request > latestAppliedRequest) {
          latestAppliedRequest = request;
          setUnreadCount(count, generation);
        }
      } catch (err) {
        console.warn('[Notif] Failed to load unread count:', err);
      }
    };
    const subscription = notificationService.subscribeToNotifications(userId, () => {
      void refreshCount();
    });
    void refreshCount();
    return () => {
      cancelled = true;
      subscription?.unsubscribe();
    };
  }, [userId, enabled, setUnreadCount]);
}
