import { describe, it, expect } from 'vitest';
import { supportTicketId, supportTicketRoute } from '../supportTicketPush';

const TICKET = 'c7320000-0000-4000-8000-000000000001';

describe('supportTicketRoute', () => {
  it('opens the ticket of a support answer or status change', () => {
    // The data ops_reply_ticket and ops_update_ticket send (00732).
    expect(supportTicketRoute({ type: 'support_ticket', ticket_id: TICKET })).toBe(
      `/profile/ticket-detail?ticketId=${TICKET}`,
    );
  });

  it('ignores every other push', () => {
    expect(supportTicketRoute(undefined)).toBeNull();
    expect(supportTicketRoute(null)).toBeNull();
    expect(supportTicketRoute('support_ticket')).toBeNull();
    expect(supportTicketRoute({ type: 'system', ticket_id: TICKET })).toBeNull();
    // The staff alert carries the ticket too, but opens the panel (supportPanelLink).
    expect(supportTicketRoute({ type: 'system', event: 'support_ticket_staff', ticket_id: TICKET })).toBeNull();
  });

  it('never builds a route from a ticket id that is not a uuid', () => {
    for (const ticketId of [undefined, 42, '', 'abc', `${TICKET}&x=1`, `../${TICKET}`, `${TICKET} `]) {
      expect(supportTicketRoute({ type: 'support_ticket', ticket_id: ticketId })).toBeNull();
    }
  });
});

describe('supportTicketId', () => {
  it('the ticket of a support push, for the web inbox (/support/<id>)', () => {
    expect(supportTicketId({ type: 'support_ticket', ticket_id: TICKET })).toBe(TICKET);
    expect(supportTicketId({ type: 'system', ticket_id: TICKET })).toBeNull();
    expect(supportTicketId({ type: 'support_ticket', ticket_id: 'x' })).toBeNull();
  });
});
