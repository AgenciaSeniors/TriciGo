import { create } from 'zustand';
import type { AppNotification } from '@tricigo/types';
import type { DriverUnreadSnapshot } from '@/services/unreadSnapshot';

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
  /** Recent sampled and delivered IDs with their server creation times. */
  unreadCountedIds: ReadonlyMap<string, number>;
  /** Inclusive time covered by truncated samples and evictions, in microseconds since epoch. */
  unreadCountedBefore: number | null;
  notifications: AppNotification[];
  isLoading: boolean;

  setUnreadCount: (
    count: number,
    request?: UnreadCountRequest,
    counted?: Pick<DriverUnreadSnapshot, 'rows' | 'countedBefore'>,
  ) => void;
  incrementUnread: (notification?: Pick<AppNotification, 'id' | 'created_at'>) => void;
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

// Postgres can create two notifications within a millisecond. Keep the remaining
// fractional digits so the later one still counts even just past the cutoff.
function createdMicros(timestamp: string): number {
  const millis = Date.parse(timestamp);
  // An unknown time sorts last and can never extend or fall inside the cutoff.
  if (!Number.isFinite(millis)) return Infinity;
  const fraction = timestamp.match(/\.(\d+)/)?.[1] ?? '';
  return millis * 1000 + Number(fraction.slice(3, 6).padEnd(3, '0'));
}

function rememberCounted(
  state: NotificationState,
  rows: DriverUnreadSnapshot['rows'],
  countedBefore?: string | null,
) {
  const ids = new Map(state.unreadCountedIds);
  let edge = state.unreadCountedBefore;
  function advance(time: number) {
    if (Number.isFinite(time) && (edge === null || time > edge)) edge = time;
  }
  if (countedBefore) advance(createdMicros(countedBefore));
  for (const row of rows) {
    ids.set(row.id, createdMicros(row.created_at));
  }
  // Evict by creation time so out-of-order deliveries advance the cutoff only
  // as far as needed. Missing timestamps still deduplicate by ID while cached.
  if (ids.size > COUNTED_IDS_MAX) {
    const oldest = [...ids].sort(([, a], [, b]) => a - b);
    for (const [id, time] of oldest) {
      if (ids.size <= COUNTED_IDS_MAX) break;
      advance(time);
      ids.delete(id);
    }
  }
  return { unreadCountedIds: ids, unreadCountedBefore: edge };
}

export function alreadyCounted(notification: AppNotification): boolean {
  const { unreadCountedIds, unreadCountedBefore } = useNotificationStore.getState();
  return unreadCountedIds.has(notification.id) ||
    (unreadCountedBefore !== null && createdMicros(notification.created_at) <= unreadCountedBefore);
}

export const useNotificationStore = create<NotificationState>((set) => ({
  unreadCount: 0,
  unreadGeneration: 0,
  unreadAppliedTicket: 0,
  unreadCountedIds: new Map(),
  unreadCountedBefore: null,
  notifications: [],
  isLoading: false,

  // An async count applies only if no local change came after it started and no newer count
  // was applied. Applying one does not bump the generation, so a newer count running at the
  // same time still lands.
  setUnreadCount: (count, request, counted) => set((s) => {
    if (request && (request.generation !== s.unreadGeneration || request.ticket <= s.unreadAppliedTicket)) return s;
    return {
      unreadCount: count,
      ...(request ? { unreadAppliedTicket: request.ticket } : { unreadGeneration: s.unreadGeneration + 1 }),
      ...(counted && rememberCounted(s, counted.rows, counted.countedBefore)),
    };
  }),
  incrementUnread: (notification) => set((s) => ({
    unreadCount: s.unreadCount + 1,
    unreadGeneration: s.unreadGeneration + 1,
    ...(notification?.id && rememberCounted(s, [notification])),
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
    unreadCountedIds: new Map(),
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
