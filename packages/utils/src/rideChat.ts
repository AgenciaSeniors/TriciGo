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
