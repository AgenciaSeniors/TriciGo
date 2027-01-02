import { create } from 'zustand';
import type { AppNotification } from '@tricigo/types';
import type { DriverUnreadSnapshot } from '@/services/unreadSnapshot';
import { useAuthStore } from '@/stores/auth.store';

/** Taken when an async unread count starts; see `startUnreadCountRequest`. */
export interface UnreadCountRequest {
  generation: number;
  ticket: number;
  /** The account the count is for: an answer for another account is dropped. */
  owner: string | null;
}

/**
 * Taken when an async inbox operation starts (a page, a read confirmation); see
 * `startInboxRequest`. Its result reaches the store only while the same account's session holds.
 */
export interface InboxRequest {
  owner: string;
  session: number;
}

interface NotificationState {
  /** The account this unread state belongs to. Another account starts from nothing. */
  unreadOwner: string | null;
  /** Bumped every time the state is emptied (sign-out, another account); see `InboxRequest`. */
  ownerSession: number;
  unreadCount: number;
  /** Bumped by every local change to the unread state. A count started before one is stale. */
  unreadGeneration: number;
  /** Ticket of the newest async count applied, so an older answer never replaces a newer one. */
  unreadAppliedTicket: number;
  /** Recent sampled and delivered IDs with their server creation times. */
  unreadCountedIds: ReadonlyMap<string, number>;
  /**
   * IDs that left `unreadCountedIds`, kept only to recognise a repeated delivery. Dropping one says
   * nothing about IDs never received, so eviction never moves `unreadCountedBefore`.
   */
  unreadEvictedIds: ReadonlySet<string>;
  /**
   * Inclusive time a server count proved covered (all unread up to it were in its total), in
   * microseconds since epoch. Only a truncated count sets it; local deliveries never do.
   */
  unreadCountedBefore: number | null;
  notifications: AppNotification[];
  /**
   * The view (account and filter) whose first page `notifications` holds, as the inbox names it;
   * null until a first page loads. The inbox shows the rows only for that view (TG-223).
   */
  listView: string | null;
  /** Bumped when something is marked read here: a page asked for before that still has it unread. */
  readVersion: number;
  isLoading: boolean;

  setUnreadCount: (
    count: number,
    request?: UnreadCountRequest,
    counted?: Pick<DriverUnreadSnapshot, 'rows' | 'countedBefore'>,
  ) => void;
  incrementUnread: (notification?: Pick<AppNotification, 'id' | 'created_at'>, owner?: string) => void;
  /** Ties the state to an account: another account (or none) clears it; the same one, or a first binding, keeps it. */
  bindOwner: (owner: string | null) => void;
  /**
   * The writes below take the request of the async operation they finish. With one, they apply only
   * while its account and session are current, and return whether they did.
   */
  decrementUnread: (by?: number, request?: InboxRequest) => boolean;
  /** A first page; `view` names what it was read for (see `listView`). */
  setNotifications: (items: AppNotification[], request?: InboxRequest, view?: string) => boolean;
  appendNotifications: (items: AppNotification[], request?: InboxRequest) => boolean;
  prependNotification: (item: AppNotification) => void;
  markRead: (id: string, request?: InboxRequest) => boolean;
  markAllRead: (request?: InboxRequest) => boolean;
  setLoading: (loading: boolean, request?: InboxRequest) => boolean;
  reset: () => void;
}

/** The count brings up to 50 ids; the ones added since are kept up to this many in all. */
const COUNTED_IDS_MAX = 200;
/**
 * Evicted IDs kept for deduplication. Past this, a forgotten ID delivered again counts once more
 * until the recount its delivery asks for fixes the total: a badge one too high for a moment is
 * better than a new notification never shown.
 */
const EVICTED_IDS_MAX = 1000;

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
  const evicted = new Set(state.unreadEvictedIds);
  let edge = state.unreadCountedBefore;
  // Only a server count proves coverage. It never moves back for the same account.
  const proven = countedBefore ? createdMicros(countedBefore) : null;
  if (proven !== null && Number.isFinite(proven) && (edge === null || proven > edge)) edge = proven;
  for (const row of rows) {
    ids.set(row.id, createdMicros(row.created_at));
    evicted.delete(row.id);
  }
  // Keep the newest by creation time. An evicted ID still deduplicates by itself, and
  // marks no other ID (older, or of the same time) as counted.
  if (ids.size > COUNTED_IDS_MAX) {
    const oldest = [...ids].sort(([, a], [, b]) => a - b);
    for (const [id] of oldest) {
      if (ids.size <= COUNTED_IDS_MAX) break;
      ids.delete(id);
      evicted.add(id);
    }
    // A Set iterates in insertion order: the first ones are the longest evicted.
    for (const id of evicted) {
      if (evicted.size <= EVICTED_IDS_MAX) break;
      evicted.delete(id);
    }
  }
  return { unreadCountedIds: ids, unreadEvictedIds: evicted, unreadCountedBefore: edge };
}

export function alreadyCounted(notification: AppNotification, owner?: string): boolean {
  const { unreadOwner, unreadCountedIds, unreadEvictedIds, unreadCountedBefore } = useNotificationStore.getState();
  // What another account counted says nothing about this one.
  if (owner !== undefined && unreadOwner !== null && unreadOwner !== owner) return false;
  return unreadCountedIds.has(notification.id) || unreadEvictedIds.has(notification.id) ||
    (unreadCountedBefore !== null && createdMicros(notification.created_at) <= unreadCountedBefore);
}

function emptyUnreadState(s: NotificationState, owner: string | null) {
  return {
    unreadOwner: owner,
    // Inbox operations started before (pages, read confirmations) stop being current.
    ownerSession: s.ownerSession + 1,
    unreadCount: 0,
    // Counts started before stop being current: an answer for the previous account is dropped.
    unreadGeneration: s.unreadGeneration + 1,
    unreadCountedIds: new Map<string, number>(),
    unreadEvictedIds: new Set<string>(),
    unreadCountedBefore: null,
    notifications: [],
    listView: null,
    isLoading: false,
  };
}

/** An inbox result for another account, or from a session since emptied, is dropped. */
function inboxCurrent(s: NotificationState, request?: InboxRequest): boolean {
  if (!request) return true;
  if (request.session !== s.ownerSession) return false;
  // With no account bound yet, the session alone decides (the binding keeps the session).
  return s.unreadOwner === null || s.unreadOwner === request.owner;
}

export const useNotificationStore = create<NotificationState>((set) => {
  /** Applies `change` only while `request` is current; tells whether it did. */
  const apply = (
    request: InboxRequest | undefined,
    change: (s: NotificationState) => Partial<NotificationState>,
  ): boolean => {
    let applied = false;
    set((s) => {
      if (!inboxCurrent(s, request)) return s;
      applied = true;
      return change(s);
    });
    return applied;
  };
  return {
  unreadOwner: null,
  ownerSession: 0,
  unreadCount: 0,
  unreadGeneration: 0,
  unreadAppliedTicket: 0,
  unreadCountedIds: new Map(),
  unreadEvictedIds: new Set(),
  unreadCountedBefore: null,
  notifications: [],
  listView: null,
  readVersion: 0,
  isLoading: false,

  // An async count applies only if no local change came after it started and no newer count
  // was applied. Applying one does not bump the generation, so a newer count running at the
  // same time still lands.
  setUnreadCount: (count, request, counted) => set((s) => {
    if (request && (
      request.generation !== s.unreadGeneration ||
      request.ticket <= s.unreadAppliedTicket ||
      // An answer for another account never reaches this bell. With none bound, it binds its own.
      (request.owner !== null && s.unreadOwner !== null && request.owner !== s.unreadOwner)
    )) return s;
    return {
      ...(request?.owner && s.unreadOwner === null && { unreadOwner: request.owner }),
      unreadCount: count,
      ...(request ? { unreadAppliedTicket: request.ticket } : { unreadGeneration: s.unreadGeneration + 1 }),
      ...(counted && rememberCounted(s, counted.rows, counted.countedBefore)),
    };
  }),
  incrementUnread: (notification, owner) => set((s) => {
    // A delivery for another account never reaches this bell. With no account bound (just
    // signed out, the subscription not yet closed) the delivery binds its own.
    if (owner !== undefined && s.unreadOwner !== null && s.unreadOwner !== owner) return s;
    return {
      ...(owner !== undefined && s.unreadOwner === null && { unreadOwner: owner }),
      unreadCount: s.unreadCount + 1,
      unreadGeneration: s.unreadGeneration + 1,
      ...(notification?.id && rememberCounted(s, [notification])),
    };
  }),
  bindOwner: (owner) => set((s) => {
    if (s.unreadOwner === owner) return s;
    // A page can arrive before the first successful unread count binds the owner.
    if (s.unreadOwner === null && s.listView && !s.listView.startsWith(owner + ':')) {
      return emptyUnreadState(s, owner);
    }
    if (s.unreadOwner === null) return { unreadOwner: owner };
    return emptyUnreadState(s, owner);
  }),
  decrementUnread: (by = 1, request) =>
    apply(request, (s) => ({
      unreadCount: Math.max(0, s.unreadCount - by),
      unreadGeneration: s.unreadGeneration + 1,
    })),
  setNotifications: (items, request, view) =>
    apply(request, () => ({ notifications: items, ...(view !== undefined && { listView: view }) })),
  appendNotifications: (items, request) =>
    apply(request, (s) => ({ notifications: [...s.notifications, ...items] })),
  prependNotification: (item) =>
    set((s) => ({
      notifications: [item, ...s.notifications],
    })),
  markRead: (id, request) =>
    apply(request, (s) => ({
      unreadGeneration: s.unreadGeneration + 1,
      readVersion: s.readVersion + 1,
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read: true } : n,
      ),
    })),
  markAllRead: (request) =>
    apply(request, (s) => ({
      unreadCount: 0,
      unreadGeneration: s.unreadGeneration + 1,
      readVersion: s.readVersion + 1,
      notifications: s.notifications.map((n) => ({ ...n, read: true })),
    })),
  setLoading: (loading, request) => apply(request, () => ({ isLoading: loading })),
  reset: () => set((s) => emptyUnreadState(s, null)),
  };
});

// The unread state follows the signed-in account, wherever it changes: a sign-out or another
// account empties it and drops the previous account's answers still on their way.
useAuthStore.subscribe((state, previous) => {
  const owner = state.user?.id ?? null;
  if (owner !== (previous.user?.id ?? null)) useNotificationStore.getState().bindOwner(owner);
});

/** Whether an inbox operation still belongs to the account and session now current. */
export function inboxRequestCurrent(request: InboxRequest): boolean {
  return inboxCurrent(useNotificationStore.getState(), request);
}

/** Stamp an async inbox operation of `owner` before it starts. */
export function startInboxRequest(owner: string): InboxRequest {
  return { owner, session: useNotificationStore.getState().ownerSession };
}

let lastUnreadTicket = 0;

/**
 * Stamp an async unread count before it starts: the inbox and the home bell share the order.
 * `owner` is the account the count asks for; it defaults to the account bound now.
 */
export function startUnreadCountRequest(owner?: string): UnreadCountRequest {
  lastUnreadTicket += 1;
  const state = useNotificationStore.getState();
  return { generation: state.unreadGeneration, ticket: lastUnreadTicket, owner: owner ?? state.unreadOwner };
}
