import { create } from 'zustand';
import type { UnreadSnapshot } from '@tricigo/api';
import type { AppNotification } from '@tricigo/types';

/** Taken when an async unread count starts; see `startUnreadCountRequest`. */
export interface UnreadCountRequest {
  generation: number;
  ticket: number;
}

interface NotificationState {
  unreadCount: number;
  /** Bumped by every local change to the unread state. A count started before one is stale. */
  unreadGeneration: number;
  /** Ticket of the newest async count applied, so an older answer never replaces a newer one. */
  unreadAppliedTicket: number;
  /**
   * Notifications a total already counted: the newest unread ones of every count applied since
   * sign-in, and each one added since. A late delivery of one of them adds nothing (TG-116 review
   * v5, R1), also after it was read (review v7, R1). Cleared only by `reset`.
   */
  unreadCountedIds: string[];
  /**
   * Set when the count applied had more unread than ids: every notification created up to this
   * time is in the total, sampled or not (TG-116 review v6, R1).
   */
  unreadCountedBefore: string | null;
  notifications: AppNotification[];
  isLoading: boolean;

  setUnreadCount: (
    count: number,
    request?: UnreadCountRequest,
    counted?: Pick<UnreadSnapshot, 'ids' | 'countedBefore'>,
  ) => void;
  incrementUnread: (id?: string) => void;
  decrementUnread: (by?: number) => void;
  setNotifications: (items: AppNotification[]) => void;
  appendNotifications: (items: AppNotification[]) => void;
  prependNotification: (item: AppNotification) => void;
  markRead: (id: string) => void;
  markAllRead: () => void;
  setLoading: (loading: boolean) => void;
  reset: () => void;
}

/** The count brings up to 50 ids; the ones added since are kept up to this many in all. */
const COUNTED_IDS_MAX = 200;

export const useNotificationStore = create<NotificationState>((set) => ({
  unreadCount: 0,
  unreadGeneration: 0,
  unreadAppliedTicket: 0,
  unreadCountedIds: [],
  unreadCountedBefore: null,
  notifications: [],
  isLoading: false,

  // An async count applies only if no local change came after it started and no newer count
  // was applied. Applying one does not bump the generation, so a newer count running at the
  // same time still lands.
  setUnreadCount: (count, request, counted) => set((s) => {
    // The ids are kept across counts: a notification seen by any count is already in a total, so
    // a late delivery of it adds nothing even after it was read and left the counts (review v7, R1).
    const fresh = new Set(counted?.ids ?? []);
    const has = {
      unreadCountedIds: [...s.unreadCountedIds.filter((id) => !fresh.has(id)), ...fresh].slice(-COUNTED_IDS_MAX),
      unreadCountedBefore: counted?.countedBefore ?? null,
    };
    if (!request) return { unreadCount: count, unreadGeneration: s.unreadGeneration + 1, ...has };
    if (request.generation !== s.unreadGeneration || request.ticket <= s.unreadAppliedTicket) return s;
    return { unreadCount: count, unreadAppliedTicket: request.ticket, ...has };
  }),
  incrementUnread: (id) => set((s) => ({
    unreadCount: s.unreadCount + 1,
    unreadGeneration: s.unreadGeneration + 1,
    ...(id && { unreadCountedIds: [...s.unreadCountedIds, id].slice(-COUNTED_IDS_MAX) }),
  })),
  decrementUnread: (by = 1) =>
    set((s) => ({
      unreadCount: Math.max(0, s.unreadCount - by),
      unreadGeneration: s.unreadGeneration + 1,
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
      unreadGeneration: s.unreadGeneration + 1,
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n,
      ),
    })),
  markAllRead: () =>
    set((s) => ({
      unreadCount: 0,
      unreadGeneration: s.unreadGeneration + 1,
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),
  setLoading: (loading) => set({ isLoading: loading }),
  reset: () => set((s) => ({
    unreadCount: 0,
    unreadGeneration: s.unreadGeneration + 1,
    unreadCountedIds: [],
    unreadCountedBefore: null,
    notifications: [],
    isLoading: false,
  })),
}));

let lastUnreadTicket = 0;

/** Stamp an async unread count before it starts: the inbox and the home bell share the order. */
export function startUnreadCountRequest(): UnreadCountRequest {
  lastUnreadTicket += 1;
  return { generation: useNotificationStore.getState().unreadGeneration, ticket: lastUnreadTicket };
}
