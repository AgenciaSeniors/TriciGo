import { create } from 'zustand';
import type { AppNotification } from '@tricigo/types';
import { countsTowardHomeBadge } from '@/lib/notificationBadge';

interface NotificationState {
  unreadCount: number;
  notifications: AppNotification[];
  isLoading: boolean;
  /**
   * Goes up when a notice is read here, or one that counts arrives: the server's answer to a question
   * from before shows the first one unread, and does not have the second one.
   */
  readVersion: number;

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

  setUnreadCount: (count) => set({ unreadCount: count }),
  incrementUnread: (notification) => set((s) => (countsTowardHomeBadge(notification)
    ? { unreadCount: s.unreadCount + 1, readVersion: s.readVersion + 1 }
    : {})),
  setNotifications: (items) => set({ notifications: items }),
  appendNotifications: (items) =>
    set((s) => ({ notifications: [...s.notifications, ...items] })),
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
