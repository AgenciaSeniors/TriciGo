import { describe, it, expect } from 'vitest';
import {
  equalSplitSharePct,
  splitAmountTrc,
  requesterShareTrc,
  canInviteToSplit,
  completedSplitBreakdown,
} from '../fareSplit';

describe('equalSplitSharePct — the share the server gives each invitee (00613)', () => {
  it('splits evenly among the requester and the invitees, rounded down to 0.01 %', () => {
    expect(equalSplitSharePct(2)).toBe(50);
    expect(equalSplitSharePct(3)).toBe(33.33);
    expect(equalSplitSharePct(4)).toBe(25);
    expect(equalSplitSharePct(5)).toBe(20);
    expect(equalSplitSharePct(6)).toBe(16.66);
    expect(equalSplitSharePct(7)).toBe(14.28);
  });

  it('gives the whole fare to a lone requester and to a nonsense count', () => {
    expect(equalSplitSharePct(1)).toBe(100);
    expect(equalSplitSharePct(0)).toBe(100);
    expect(equalSplitSharePct(Number.NaN)).toBe(100);
  });
});

describe('splitAmountTrc — what complete_ride_and_pay charges a split', () => {
  it('rounds fare × share / 100 half up, like Postgres ROUND', () => {
    expect(splitAmountTrc(1000, 33.33)).toBe(333);
    expect(splitAmountTrc(1250, 33.33)).toBe(417); // 416.625
    expect(splitAmountTrc(1, 50)).toBe(1); // 0.5
    expect(splitAmountTrc(5000, 25)).toBe(1250);
  });

  it('reads the share as PostgREST may send a numeric: a string', () => {
    expect(splitAmountTrc(1000, '33.33')).toBe(333);
  });

  it('charges nothing for a missing or non-positive share', () => {
    expect(splitAmountTrc(1000, 0)).toBe(0);
    expect(splitAmountTrc(1000, Number.NaN)).toBe(0);
  });
});

describe('requesterShareTrc — "Tu parte" for whoever asked for the ride', () => {
  it('is the fare minus every invitee’s part: the requester absorbs the rounding', () => {
    expect(requesterShareTrc(1000, [{ share_pct: 33.33 }, { share_pct: 33.33 }])).toBe(334);
    expect(requesterShareTrc(1000, [{ share_pct: 25 }, { share_pct: 25 }, { share_pct: 25 }])).toBe(250);
  });

  it('is the whole fare with no invitees', () => {
    expect(requesterShareTrc(1000, [])).toBe(1000);
  });

  it('shows what the old app shares really left the requester', () => {
    // Before 00613 the apps sent 50 % and then 33.33 %, and the screen said
    // "Tu parte ~333" while the requester owed 167.
    expect(requesterShareTrc(1000, [{ share_pct: 50 }, { share_pct: 33.33 }])).toBe(167);
  });

  it('is never negative', () => {
    expect(requesterShareTrc(100, [{ share_pct: 100 }, { share_pct: 50 }])).toBe(0);
  });
});

describe('canInviteToSplit — when the requester can invite someone (split_insert policy)', () => {
  it.each(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup'])(
    'lets a TriciCoin ride invite while it is %s',
    (status) => {
      expect(canInviteToSplit({ payment_method: 'tricicoin', status })).toBe(true);
    },
  );

  it.each(['in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed'])(
    'does not offer it once the ride is %s: the server rejects the insert',
    (status) => {
      expect(canInviteToSplit({ payment_method: 'tricicoin', status })).toBe(false);
    },
  );

  it.each(['cash', 'mixed', 'corporate'])('does not offer it on a %s ride', (payment_method) => {
    expect(canInviteToSplit({ payment_method, status: 'accepted' })).toBe(false);
  });

  it('does not offer it without a ride', () => {
    expect(canInviteToSplit(null)).toBe(false);
    expect(canInviteToSplit(undefined)).toBe(false);
  });
});

describe('completedSplitBreakdown — the split card of a completed ride (00637)', () => {
  const split = (over: Partial<{
    id: string;
    share_pct: number | string;
    amount_trc: number | null;
    payment_status: string;
    accepted_at: string | null;
  }> = {}) => ({
    id: 's1',
    share_pct: 50,
    amount_trc: 2060,
    payment_status: 'paid',
    accepted_at: '2026-11-23T10:00:00Z',
    ...over,
  });

  it('shows an invitee without balance as cash, not "✓ Pagado 0" (QA R9-02)', () => {
    // Ride 845c7811: 4,120 TRC, 50 % to an invitee with 0 balance. The server
    // charged the invitee 0, marked the split paid and moved 2,060 to cash.
    const b = completedSplitBreakdown(4120, 0, [split({ amount_trc: 0 })]);
    expect(b.requesterTrc).toBe(2060);
    expect(b.participants).toEqual([
      { id: 's1', expectedTrc: 2060, walletTrc: 0, cashTrc: 2060, status: 'cash' },
    ]);
  });

  it('shows a wallet that paid its whole part as paid', () => {
    const b = completedSplitBreakdown(4120, 0, [split()]);
    expect(b.requesterTrc).toBe(2060);
    expect(b.participants[0]).toMatchObject({ walletTrc: 2060, cashTrc: 0, status: 'paid' });
  });

  it('splits a wallet that held part of the share into wallet and cash', () => {
    const b = completedSplitBreakdown(4120, 0, [split({ amount_trc: 500 })]);
    expect(b.participants[0]).toMatchObject({ expectedTrc: 2060, walletTrc: 500, cashTrc: 1560, status: 'partly_cash' });
    expect(b.requesterTrc).toBe(2060);
  });

  it('rounds each share like the server and leaves the rounding to the requester', () => {
    const b = completedSplitBreakdown(1000, 0, [
      split({ id: 'a', share_pct: '33.33', amount_trc: 333 }),
      split({ id: 'b', share_pct: 33.33, amount_trc: 0 }),
    ]);
    expect(b.requesterTrc).toBe(334);
    expect(b.participants.map((p) => [p.id, p.status, p.cashTrc])).toEqual([
      ['a', 'paid', 0],
      ['b', 'cash', 333],
    ]);
  });

  it('adds the tip to the requester, who pays it alone (add_tip)', () => {
    const b = completedSplitBreakdown(4120, 300, [split({ amount_trc: 0 })]);
    expect(b.requesterTrc).toBe(2360);
  });

  it('leaves out an invite nobody answered: the server charged its part to the requester', () => {
    const b = completedSplitBreakdown(4120, 0, [
      split({ id: 'pending', accepted_at: null, payment_status: 'pending', amount_trc: null }),
    ]);
    expect(b.participants).toEqual([]);
    expect(b.requesterTrc).toBe(4120);
  });

  it('shows an accepted share the screen has not seen charged yet as its expected part', () => {
    const b = completedSplitBreakdown(4120, 0, [split({ payment_status: 'pending', amount_trc: null })]);
    expect(b.participants[0]).toEqual({ id: 's1', expectedTrc: 2060, walletTrc: 0, cashTrc: 0, status: 'accepted' });
    expect(b.requesterTrc).toBe(2060);
  });
});
