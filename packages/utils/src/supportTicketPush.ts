/**
 * Where a support push about the person's own ticket opens.
 *
 * Support's answer and a status change (`ops_reply_ticket`, `ops_update_ticket`, 00732) reach the
 * rider and driver apps with `data = { type: 'support_ticket', ticket_id }` and no category, so
 * send-push leaves `data.type` alone and the inbox keeps the row as `system`: both the tap on the push
 * and the tap in the inbox decide by `data.type`, like the fleet updates.
 */
export const SUPPORT_TICKET_PUSH_TYPE = 'support_ticket';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The ticket screen for a support push; null for any other push or a ticket id that is not a uuid. */
export function supportTicketRoute(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { type, ticket_id: ticketId } = data as Record<string, unknown>;
  if (type !== SUPPORT_TICKET_PUSH_TYPE || typeof ticketId !== 'string' || !UUID.test(ticketId)) return null;
  return `/profile/ticket-detail?ticketId=${ticketId}`;
}
