/**
 * Ride statuses in which the chat accepts messages. The server enforces the
 * same list (`tg_ride_messages_client_guard`, migration 00653) and answers
 * `chat_closed` outside it, so the composer is disabled there (QA R6-06).
 */
export const RIDE_CHAT_OPEN_STATUSES = [
  'accepted',
  'driver_en_route',
  'arrived_at_pickup',
  'in_progress',
  'arrived_at_destination',
] as const;

export function isRideChatOpen(status: string | null | undefined): boolean {
  return !!status && (RIDE_CHAT_OPEN_STATUSES as readonly string[]).includes(status);
}

/**
 * Whether an open chat should read its ride's status again: while the status
 * is unknown (the first read failed) or the chat is still open. A known
 * closed status stops it (QA R8-08 review).
 */
export function shouldRefreshRideChatStatus(status: string | null | undefined): boolean {
  return status == null || isRideChatOpen(status);
}

interface KeyedChatMessage {
  id: string;
  sender_id: string;
  client_key?: string | null;
}

/** Names a message the same way before and after it is saved: its `id` changes then, its key does not (00811). The
 * other person can read a key and repeat it, so it counts with its sender. */
export const chatMessageKey = (m: KeyedChatMessage): string => (m.client_key ? `${m.sender_id}:${m.client_key}` : m.id);

/**
 * Add a message to a thread that may already show it. The sender's own message
 * is on screen under the id its device gave it, and the server's row brings
 * that id as `client_key` (00811): the row takes the bubble's place, whether it
 * comes from the send, from realtime or from the poll.
 */
export function addChatMessage<T extends KeyedChatMessage>(messages: T[], incoming: T): T[] {
  if (messages.some((m) => m.id === incoming.id)) return messages;
  const key = incoming.client_key;
  const at = key
    ? messages.findIndex((m) => m.sender_id === incoming.sender_id && (m.id === key || m.client_key === key))
    : -1;
  if (at === -1) return [...messages, incoming];
  // A stand-in (its id is the key) never replaces the server's row.
  if (incoming.id === key) return messages;
  return messages.map((m, i) => (i === at ? incoming : m));
}

/** A message still on this device, drawn as the bubble of the open chat. */
export type PendingChatBubble = KeyedChatMessage & { ride_id: string; body: string; created_at: string; read_at: null; _pending: true };

export function pendingChatBubble(m: { localId: string; rideId: string; senderId: string; body: string; queuedAt: number }): PendingChatBubble {
  return {
    id: m.localId, client_key: m.localId, ride_id: m.rideId, sender_id: m.senderId, body: m.body,
    created_at: new Date(m.queuedAt).toISOString(), read_at: null, _pending: true,
  };
}

/** The saved message in the place of its bubble. It may already be in the thread: realtime or the poll were first. */
export function settlePendingBubble<T extends KeyedChatMessage>(messages: T[], localId: string, saved: T): T[] {
  // The stand-in of a message that could not be read back has the bubble's own id.
  if (saved.id !== localId && messages.some((m) => m.id === saved.id)) return messages.filter((m) => m.id !== localId);
  return messages.some((m) => m.id === localId)
    ? messages.map((m) => (m.id === localId ? saved : m))
    : addChatMessage(messages, saved);
}

/**
 * The thread once the server's messages load: those, and after them what came
 * while they were loading, a message saved or received since and the account's
 * own bubbles that are still waiting. Without this, loading the thread erased
 * the message the person had just written (TG-471).
 */
export function withPendingBubbles<T extends KeyedChatMessage & { ride_id: string }>(
  loaded: T[], shown: T[], rideId: string, userId: string | null | undefined,
): T[] {
  return shown
    .filter((m) => m.ride_id === rideId && (!(m as { _pending?: boolean })._pending || m.sender_id === userId))
    .reduce(addChatMessage, loaded);
}
