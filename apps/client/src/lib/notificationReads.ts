import { getHomeBadgeCount } from '@/lib/notificationBadge';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';

/**
 * The server's answer, asked for again while something read here crosses it on its way: used as it
 * came, it would show that notice unread again. Undefined once nobody wants it.
 */
export async function askAfterReads<T>(ask: () => Promise<T>, wanted: () => boolean): Promise<T | undefined> {
  const version = () => useNotificationStore.getState().readVersion;
  for (;;) {
    const asked = version();
    const answer = await ask();
    if (!wanted()) return undefined;
    if (version() === asked) return answer;
  }
}

/** The order the counts were asked in: an older one never replaces a newer one. */
let lastCountAsked = 0;
let lastCountShown = 0;

/** Puts the server's number on the bell of Home. The inbox and Home both ask through here. */
export async function refreshHomeBadge(userId: string, wanted = () => true): Promise<void> {
  let ticket = 0;
  const count = await askAfterReads(
    () => {
      ticket = ++lastCountAsked;
      return getHomeBadgeCount(userId);
    },
    () => ticket > lastCountShown && useAuthStore.getState().user?.id === userId && wanted(),
  );
  if (count === undefined) return;
  lastCountShown = ticket;
  useNotificationStore.getState().setUnreadCount(count);
}
