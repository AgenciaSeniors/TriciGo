import { create } from 'zustand';
import type { AppNotification } from '@tricigo/types';
import { countsTowardHomeBadge } from '@/lib/notificationBadge';

interface NotificationState {
  unreadCount: number;
  notifications: AppNotification[];
  isLoading: boolean;
  /** Goes up when a notice is read here: the server's answer to a question from before shows it unread. */
  readVersion: number;
  /** Goes up when a notice that counts arrives: a count asked for before does not have it. */
  arrivalVersion: number;

  setUnreadCount: (count: number) => void;
  incrementUnread: (notification: AppNotification) => void;
  setNotifications: (items: AppNotification[]) => void;
  appendNotifications: (items: AppNotification[]) => void;
  prependNotification: (item: AppNotification) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  setLoading: (loading: boolean) => void;
  reset: () => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
  unreadCount: 0,
  notifications: [],
  isLoading: false,
  readVersion: 0,
  arrivalVersion: 0,

  setUnreadCount: (count) => set({ unreadCount: count }),
  incrementUnread: (notification) => set((s) => (countsTowardHomeBadge(notification)
    ? { unreadCount: s.unreadCount + 1, arrivalVersion: s.arrivalVersion + 1 }
    : {})),
  setNotifications: (items) => set({ notifications: items }),
  // Each notice that arrives moves the list of the server one place: its next page starts with a row already here.
  appendNotifications: (items) =>
    set((s) => {
      const listed = new Set(s.notifications.map((n) => n.id));
      return { notifications: [...s.notifications, ...items.filter((n) => !listed.has(n.id))] };
    }),
  prependNotification: (item) =>
    set((s) => ({
      notifications: [item, ...s.notifications],
    })),
  markRead: (id) =>
    set((s) => ({
      readVersion: s.readVersion + 1,
      unreadCount: Math.max(0, s.unreadCount - (s.notifications.some((n) => n.id === id && countsTowardHomeBadge(n)) ? 1 : 0)),
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n,
      ),
    })),
  markAllRead: () =>
    set((s) => ({
      readVersion: s.readVersion + 1,
      unreadCount: 0,
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),
  setLoading: (loading) => set({ isLoading: loading }),
  reset: () => set({ unreadCount: 0, notifications: [], isLoading: false }),
}));
