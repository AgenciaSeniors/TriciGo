/**
 * What the check under the rider's own chat bubble says.
 *
 * TG-91: a message sent without internet waits in the queue (useChat marks it
 * `_pending`), and it showed the same single check as a sent one. It is
 * `queued` until the server has it.
 */
export type OwnMessageStatus = 'queued' | 'sent' | 'read';

export function ownMessageStatus(message: { read_at?: string | null; _pending?: boolean }): OwnMessageStatus {
  if (message._pending) return 'queued';
  return message.read_at ? 'read' : 'sent';
}
