import { create } from 'zustand';
import type { AppNotification } from '@tricigo/types';
import { countsTowardHomeBadge } from '@/lib/notificationBadge';

interface NotificationState {
  unreadCount: number;
  notifications: AppNotification[];
  isLoading: boolean;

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

  setUnreadCount: (count) => set({ unreadCount: count }),
  incrementUnread: (notification) => set((s) => ({
    unreadCount: s.unreadCount + (countsTowardHomeBadge(notification) ? 1 : 0),
  })),
  setNotifications: (items) => set({ notifications: items }),
  appendNotifications: (items) =>
    set((s) => ({ notifications: [...s.notifications, ...items] })),
  prependNotification: (item) =>
    set((s) => ({
      notifications: [item, ...s.notifications],
    })),
  markRead: (id) =>
    set((s) => ({
      unreadCount: Math.max(0, s.unreadCount - (s.notifications.some((n) => n.id === id && countsTowardHomeBadge(n)) ? 1 : 0)),
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n,
      ),
    })),
  markAllRead: () =>
    set((s) => ({
      unreadCount: 0,
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),
  setLoading: (loading) => set({ isLoading: loading }),
  reset: () => set({ unreadCount: 0, notifications: [], isLoading: false }),
}));
