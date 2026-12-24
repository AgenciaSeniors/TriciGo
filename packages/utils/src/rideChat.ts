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
