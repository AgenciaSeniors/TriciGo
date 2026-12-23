import { getHomeBadgeCount } from '@/lib/notificationBadge';
import { useAuthStore } from '@/stores/auth.store';
import { useNotificationStore } from '@/stores/notification.store';

/**
 * The server's answer, asked for again while something read here, or a notice that arrives, crosses it
 * on its way: used as it came, it would show the first one unread again, or take the second one off. `apply` takes it in the same step that checks it: handed
 * back with a return, something could be read here in between. Not called once nobody wants it.
 */
export async function askAfterReads<T>(ask: () => Promise<T>, wanted: () => boolean, apply: (answer: T) => void): Promise<void> {
  const version = () => useNotificationStore.getState().readVersion;
  for (;;) {
    const asked = version();
    const answer = await ask();
    if (!wanted()) return;
    if (version() === asked) {
      apply(answer);
      return;
    }
  }
}

/** The order the counts were asked in: an older one never replaces a newer one. */
let lastCountAsked = 0;
let lastCountShown = 0;

/** Puts the server's number on the bell of Home. The inbox and Home both ask through here. */
export async function refreshHomeBadge(userId: string, wanted = () => true): Promise<void> {
  let ticket = 0;
  await askAfterReads(
    () => {
      ticket = ++lastCountAsked;
      return getHomeBadgeCount(userId);
    },
    () => ticket > lastCountShown && useAuthStore.getState().user?.id === userId && wanted(),
    (count) => {
      lastCountShown = ticket;
      useNotificationStore.getState().setUnreadCount(count);
    },
  );
}
