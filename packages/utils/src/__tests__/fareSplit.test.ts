import { describe, it, expect } from 'vitest';
import {
  equalSplitSharePct,
  splitAmountTrc,
  requesterShareTrc,
  isChargedSplit,
  canInviteToSplit,
  canWithdrawSplit,
  completedSplitBreakdown,
  inviteeShareTrc,
  requesterOwnPayment,
  settledSplitFare,
} from '../fareSplit';
import type { Ride, RideSplit } from '@tricigo/types';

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

describe('canInviteToSplit — when the ride screen offers an invite (TriciCoin, before pickup)', () => {
  it.each(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup'])(
    'lets a TriciCoin ride invite while it is %s',
    (status) => {
      expect(canInviteToSplit({ payment_method: 'tricicoin', status })).toBe(true);
    },
  );

  it.each(['in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed'])(
    'does not offer it once the ride is %s: split_insert rejects the insert',
    (status) => {
      expect(canInviteToSplit({ payment_method: 'tricicoin', status })).toBe(false);
    },
  );

  // split_insert does not check the payment method: createSplitInvite does,
  // and only a TriciCoin ride charges invitees.
  it.each(['cash', 'mixed', 'corporate'])('does not offer it on a %s ride', (payment_method) => {
    expect(canInviteToSplit({ payment_method, status: 'accepted' })).toBe(false);
  });

  it('does not offer it without a ride', () => {
    expect(canInviteToSplit(null)).toBe(false);
    expect(canInviteToSplit(undefined)).toBe(false);
  });
});

describe('canWithdrawSplit — "Quitar" only where withdraw_split_invite (00620) allows it (TG-84)', () => {
  const pending = { paid_at: null, payment_status: 'pending' };
  const accepted = { ...pending, accepted_at: '2026-12-06T21:00:00Z' };

  it.each(['searching', 'accepted', 'driver_en_route', 'arrived_at_pickup'])(
    'allows it while the ride is %s, for a pending or an accepted invite',
    (status) => {
      expect(canWithdrawSplit(status, pending)).toBe(true);
      expect(canWithdrawSplit(status, accepted)).toBe(true);
    },
  );

  it.each(['in_progress', 'arrived_at_destination', 'completed', 'canceled', 'disputed'])(
    'refuses it once the ride is %s (too_late)',
    (status) => {
      expect(canWithdrawSplit(status, accepted)).toBe(false);
    },
  );

  it('refuses a split that is paid or being charged (kept)', () => {
    expect(canWithdrawSplit('accepted', { paid_at: '2026-12-06T21:30:00Z', payment_status: 'paid' })).toBe(false);
    expect(canWithdrawSplit('accepted', { paid_at: '2026-12-06T21:30:00Z', payment_status: 'pending' })).toBe(false);
    expect(canWithdrawSplit('accepted', { paid_at: null, payment_status: 'failed' })).toBe(false);
  });

  it('refuses it when the ride is not known', () => {
    expect(canWithdrawSplit(null, pending)).toBe(false);
    expect(canWithdrawSplit(undefined, pending)).toBe(false);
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

  describe('the requester row, when the requester wallet fell short too', () => {
    it('separates the requester cash part from the invitee cash (both short)', () => {
      // Fare 4,120, invitee at 50 % with 0, requester with 1,000: the server
      // charges the wallets 0 and 1,000 and leaves 3,120 to cash.
      const b = completedSplitBreakdown(4120, 0, [split({ amount_trc: 0 })], {
        payment_method: 'mixed',
        cash_amount_cup: 3120,
      });
      expect(b.requesterTrc).toBe(2060);
      expect(b.requester).toEqual({ walletTrc: 1000, cashTrc: 1060, status: 'partly_cash' });
      expect(b.participants[0]).toMatchObject({ cashTrc: 2060, status: 'cash' });
    });

    it('shows only the requester in cash when the invitee paid', () => {
      const b = completedSplitBreakdown(4120, 0, [split()], { payment_method: 'mixed', cash_amount_cup: 2060 });
      expect(b.requester).toEqual({ walletTrc: 0, cashTrc: 2060, status: 'cash' });
    });

    it('keeps the tip on the wallet: add_tip debits it and never goes to cash', () => {
      const b = completedSplitBreakdown(4120, 300, [split()], { payment_method: 'mixed', cash_amount_cup: 2060 });
      expect(b.requesterTrc).toBe(2360);
      expect(b.requester).toEqual({ walletTrc: 300, cashTrc: 2060, status: 'partly_cash' });
    });

    it('leaves the requester paid when all the ride cash is the invitee part', () => {
      const b = completedSplitBreakdown(4120, 0, [split({ amount_trc: 0 })], {
        payment_method: 'mixed',
        cash_amount_cup: 2060,
      });
      expect(b.requester).toEqual({ walletTrc: 2060, cashTrc: 0, status: 'paid' });
    });

    it('does not guess while an invitee charge is not on screen yet', () => {
      const b = completedSplitBreakdown(4120, 0, [split({ payment_status: 'pending', amount_trc: null })], {
        payment_method: 'mixed',
        cash_amount_cup: 3120,
      });
      expect(b.requester).toEqual({ walletTrc: 2060, cashTrc: 0, status: 'paid' });
    });

    it('never moves more than the requester share to cash, and ignores a TriciCoin ride', () => {
      expect(
        completedSplitBreakdown(4120, 0, [split()], { payment_method: 'mixed', cash_amount_cup: 9999 }).requester,
      ).toEqual({ walletTrc: 0, cashTrc: 2060, status: 'cash' });
      expect(
        completedSplitBreakdown(4120, 0, [split()], { payment_method: 'tricicoin', cash_amount_cup: 500 }).requester,
      ).toEqual({ walletTrc: 2060, cashTrc: 0, status: 'paid' });
    });
  });
});

describe('isChargedSplit (TG-109)', () => {
  it('an accepted or paid invite is charged; a pending one is paid by the requester (00616)', () => {
    expect(isChargedSplit({ accepted_at: '2026-12-10T12:00:00Z', payment_status: 'pending' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'paid' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'pending' })).toBe(false);
    expect(isChargedSplit({})).toBe(false);
  });
});

describe('inviteeShareTrc — what the guest pays, from the invite card data (TG-84)', () => {
  it('takes the discount off before splitting, like complete_ride_and_pay (00537)', () => {
    // ROUND((2000 − 299) × 50 / 100) = ROUND(850.5) = 851, not 1,000.
    expect(inviteeShareTrc({ estimated_fare_trc: 2000, estimated_fare_cup: 2000, discount_amount_cup: 299 }, 50)).toBe(851);
  });

  it('with no discount the net estimate is the fare', () => {
    expect(inviteeShareTrc({ estimated_fare_trc: 2000, estimated_fare_cup: 2000, discount_amount_cup: 0 }, 50)).toBe(1000);
  });

  it('gives nothing from the gross estimate alone (get_my_split_invites, 00616)', () => {
    expect(inviteeShareTrc({ estimated_fare_trc: 2000 }, 50)).toBeNull();
    expect(inviteeShareTrc({ estimated_fare_trc: 2000, discount_amount_cup: null }, 50)).toBeNull();
  });

  it('gives nothing without a TRC fare', () => {
    expect(inviteeShareTrc({ estimated_fare_trc: null, discount_amount_cup: 0 }, 50)).toBeNull();
    expect(inviteeShareTrc(null, 50)).toBeNull();
  });

  it('a discount that covers the whole estimate leaves a known 0, not an unknown amount (review R2)', () => {
    expect(inviteeShareTrc({ estimated_fare_trc: 1000, estimated_fare_cup: 1000, discount_amount_cup: 1000 }, 50)).toBe(0);
    expect(inviteeShareTrc({ estimated_fare_trc: 1000, estimated_fare_cup: 1000, discount_amount_cup: 1500 }, 50)).toBe(0);
  });

  it('an estimate of 0 is not known yet', () => {
    expect(inviteeShareTrc({ estimated_fare_trc: 0, estimated_fare_cup: 0, discount_amount_cup: 0 }, 50)).toBeNull();
  });
});

describe('requesterOwnPayment — the wallet and cash the requester paid (TG-111)', () => {
  const ride = (over: Partial<Ride> = {}) => ({
    status: 'completed', payment_method: 'mixed', is_split: true,
    final_fare_cup: 4569, final_fare_trc: 4569, tip_amount: 0,
    wallet_amount_cup: 3285, cash_amount_cup: 1284, ...over,
  }) as Ride;
  const split = (over: Partial<RideSplit> = {}) => ({
    id: 's1', share_pct: 50, amount_trc: 2285, payment_status: 'paid',
    accepted_at: '2026-12-13T10:00:00Z', ...over,
  }) as RideSplit;

  it('is the ride\'s own figures on a ride that was not split', () => {
    expect(requesterOwnPayment(ride({ is_split: false }), null)).toEqual({ walletCup: 3285, cashCup: 1284 });
  });

  it('counts the tip in the wallet, where add_tip takes it from', () => {
    expect(requesterOwnPayment(ride({ is_split: false, tip_amount: 300 }), null)).toEqual({ walletCup: 3585, cashCup: 1284 });
    expect(requesterOwnPayment(ride({ tip_amount: 300 }), [split()])).toEqual({ walletCup: 1300, cashCup: 1284 });
  });

  it('is unknown until the splits load', () => {
    expect(requesterOwnPayment(ride(), null)).toBeNull();
  });

  it('leaves out the cash of nobody else: the invitee paid 2,285 from the wallet', () => {
    expect(requesterOwnPayment(ride(), [split()])).toEqual({ walletCup: 1000, cashCup: 1284 });
  });

  it('is the ride\'s own figures when no invitee is left', () => {
    const pending = split({ accepted_at: null, payment_status: 'pending', amount_trc: null });
    expect(requesterOwnPayment(ride({ wallet_amount_cup: 1000, cash_amount_cup: 3569 }), [pending]))
      .toEqual({ walletCup: 1000, cashCup: 3569 });
    expect(requesterOwnPayment(ride({ wallet_amount_cup: 1000, cash_amount_cup: 3569 }), []))
      .toEqual({ walletCup: 1000, cashCup: 3569 });
  });

  it('is unknown while the two parts of a mixed ride are not on the row (TG-109)', () => {
    for (const over of [{ wallet_amount_cup: 0, cash_amount_cup: 0 }, { wallet_amount_cup: null, cash_amount_cup: null }] as Partial<Ride>[]) {
      expect(requesterOwnPayment(ride({ is_split: false, ...over }), null)).toBeNull();
      expect(requesterOwnPayment(ride(over), [split()])).toBeNull();
      expect(settledSplitFare(ride(over), [split()])).toBeNull();
    }
  });

  it('the accepted rows lead over the mark of the ride (TG-109)', () => {
    expect(requesterOwnPayment(ride({ is_split: false }), [split()])).toEqual({ walletCup: 1000, cashCup: 1284 });
  });

  it('is unknown while an invitee accepted and was not charged yet', () => {
    expect(requesterOwnPayment(ride(), [split({ payment_status: 'pending', amount_trc: null })])).toBeNull();
  });
});
