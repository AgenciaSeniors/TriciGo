import { describe, it, expect } from 'vitest';
import { supportPanelLink } from '../supportPanelLink';

const RIDE = '7a28083f-dde9-4fb8-8ab8-25989fb196ef';
const URL = `https://admin.tricigo.com/rides/${RIDE}/assist`;

describe('supportPanelLink', () => {
  it('returns the assist page of a support push (help, wait and owner alerts)', () => {
    for (const event of ['support_help', 'support_wait', 'support_owner']) {
      expect(supportPanelLink({ type: 'system', event, ride_id: RIDE, url: URL })).toBe(URL);
    }
  });

  it('accepts the exact data the server stores (00683 _support_send)', () => {
    // Copied from a notifications row of 2026-11-17.
    expect(
      supportPanelLink({
        url: URL,
        type: 'system',
        event: 'support_help',
        ride_id: RIDE,
      }),
    ).toBe(URL);
  });

  it('ignores pushes that are not support alerts', () => {
    expect(supportPanelLink({ type: 'system', url: URL })).toBeNull();
    expect(supportPanelLink({ type: 'ride', event: 'ride_assigned', url: URL })).toBeNull();
    expect(supportPanelLink({ type: 'system', event: 'support_ride_update', url: URL })).toBe(URL);
  });

  // The data _ride_dispute_opened sends to the team (00856).
  it('opens the dispute of a new-dispute alert, and no other address of that page', () => {
    const page = `https://admin.tricigo.com/disputes?dispute=${RIDE}`;
    const link = (url: string) => supportPanelLink({ type: 'system', event: 'support_dispute_staff', dispute_id: RIDE, url });
    expect(link(page)).toBe(page);
    for (const url of ['https://admin.tricigo.com/disputes', `${page}&x=1`, `${page}#x`, `https://admin.tricigo.com/disputes?dispute=x`, page.replace('admin.', '')]) {
      expect(link(url)).toBeNull();
    }
  });

  it('returns null without a usable url', () => {
    expect(supportPanelLink(undefined)).toBeNull();
    expect(supportPanelLink(null)).toBeNull();
    expect(supportPanelLink('support_help')).toBeNull();
    expect(supportPanelLink({ event: 'support_help', ride_id: RIDE })).toBeNull();
    expect(supportPanelLink({ event: 'support_help', url: 42 })).toBeNull();
  });

  it('only opens the panel assist page, never another site or page', () => {
    const bad = [
      `http://admin.tricigo.com/rides/${RIDE}/assist`,
      `https://admin.tricigo.com.evil.example/rides/${RIDE}/assist`,
      `https://admin.tricigo.com@evil.example/rides/${RIDE}/assist`,
      `https://evil.example/?u=https://admin.tricigo.com/rides/${RIDE}/assist`,
      `https://tricigo.com/rides/${RIDE}/assist`,
      `https://admin.tricigo.com/users/${RIDE}`,
      `https://admin.tricigo.com/rides/${RIDE}/assist?next=https://evil.example`,
      `https://admin.tricigo.com/rides/${RIDE}/assist#x`,
      `https://admin.tricigo.com/rides/../settings/assist`,
      `https://admin.tricigo.com/rides/not-a-uuid/assist`,
      ` ${URL}`,
      `${URL}\n`,
      `javascript:alert(1)//${URL}`,
    ];
    for (const url of bad) {
      expect(supportPanelLink({ event: 'support_help', url })).toBeNull();
    }
  });

  describe('the new-ticket alert (00732)', () => {
    const TICKET = 'c7320000-0000-4000-8000-000000000001';
    const TICKET_URL = `https://admin.tricigo.com/support?ticket=${TICKET}`;

    it('opens the support page with the ticket', () => {
      // The data _support_ticket_staff_alert sends (category system).
      expect(
        supportPanelLink({ type: 'system', event: 'support_ticket_staff', ticket_id: TICKET, url: TICKET_URL }),
      ).toBe(TICKET_URL);
    });

    it('never another query, page or site', () => {
      const bad = [
        `https://admin.tricigo.com/support?ticket=${TICKET}&next=https://evil.example`,
        `https://admin.tricigo.com/support?ticket=not-a-uuid`,
        `https://admin.tricigo.com/support?other=${TICKET}`,
        `https://admin.tricigo.com/support?ticket=${TICKET}#x`,
        `https://admin.tricigo.com/supportx?ticket=${TICKET}`,
        `https://admin.tricigo.com.evil.example/support?ticket=${TICKET}`,
        `http://admin.tricigo.com/support?ticket=${TICKET}`,
        `${TICKET_URL}\n`,
      ];
      for (const url of bad) {
        expect(supportPanelLink({ event: 'support_ticket_staff', url })).toBeNull();
      }
    });

    it('only for support events', () => {
      expect(supportPanelLink({ type: 'support_ticket', url: TICKET_URL })).toBeNull();
    });
  });

  it('accepts an upper-case ride id', () => {
    const upper = `https://admin.tricigo.com/rides/${RIDE.toUpperCase()}/assist`;
    expect(supportPanelLink({ event: 'support_wait', url: upper })).toBe(upper);
  });
});
