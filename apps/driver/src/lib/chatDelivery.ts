import type { ChatMessage } from '@tricigo/types';

/** Where one of my own chat messages is: still on the phone, on the server, or seen by the rider. */
export type ChatDelivery = 'queued' | 'sent' | 'read';

/**
 * The state the chat shows next to one of my own messages (TG-113).
 *
 * useChat adds an optimistic copy with `_pending: true` before the insert answers, and keeps the
 * flag while the message waits in the offline queue. The server row that replaces that copy (after
 * the insert, or when the queue drains) has no `_pending`, so the clock turns into a check once the
 * message has left the phone. `_pending` is not part of ChatMessage: it never comes from the server.
 *
 * Same as apps/client/src/lib/chatMessageStatus.ts (ownMessageStatus) (both useChat hooks set the flag): keep them in sync.
 */
export function chatDelivery(message: ChatMessage): ChatDelivery {
  if ((message as ChatMessage & { _pending?: boolean })._pending) return 'queued';
  return message.read_at ? 'read' : 'sent';
}
