import { describe, expect, it } from 'vitest';
import { isChargedSplit } from '../fareSplit';
import { ridePaymentPhase, ridePaymentTexts, ridePaymentView, shownRidePaymentKind } from '../ridePayment';
import { formatCUP, formatTRC } from '../currency';

const base = {
  status: 'in_progress',
  payment_method: 'cash',
  estimated_fare_cup: 1544,
  estimated_fare_trc: 1544,
  final_fare_cup: null,
  final_fare_trc: null,
  discount_amount_cup: 0,
  tip_amount: 0,
};

describe('ridePaymentPhase', () => {
  it.each([
    ['searching', 'before'],
    ['accepted', 'before'],
    ['driver_en_route', 'before'],
    ['arrived_at_pickup', 'before'],
    ['in_progress', 'before'],
    ['arrived_at_destination', 'arrived'],
    ['completed', 'closed'],
    ['disputed', 'closed'],
    ['canceled', null],
    [null, null],
  ])('%s → %s', (status, phase) => {
    expect(ridePaymentPhase(status)).toBe(phase);
  });
});

describe('ridePaymentView', () => {
  it('a figure is final only on a closed ride with final_fare_cup', () => {
    expect(ridePaymentView({ ...base, status: 'arrived_at_destination' })?.fixed).toBe(false);
    // complete_ride_and_pay writes final_fare_cup with the status; a row without it is not final.
    expect(ridePaymentView({ ...base, status: 'completed', completed_at: '2026-12-26T10:00:00Z' })?.fixed).toBe(false);
    expect(ridePaymentView({ ...base, status: 'completed', final_fare_cup: 1600 })).toMatchObject({
      fixed: true,
      kind: 'cash',
      cashCup: 1600,
    });
  });

  it('before completion the estimate is the fare minus the discount, without the wait', () => {
    expect(ridePaymentView({ ...base, discount_amount_cup: 200 })?.cashCup).toBe(1344);
  });

  it('a ride support moved to disputed before it was charged: nothing to pay is certain', () => {
    expect(ridePaymentView({ ...base, status: 'disputed' })).toBeNull();
    // Disputed after it closed: the server already charged it.
    expect(ridePaymentView({ ...base, status: 'disputed', final_fare_cup: 1544 })).toMatchObject({ fixed: true, cashCup: 1544 });
  });

  it('a ride closed without a charge asks for nothing: a dispute from before it, settled later (00187, R1-03)', () => {
    for (const payment_method of ['cash', 'tricicoin', 'mixed', 'corporate']) {
      expect(ridePaymentView({ ...base, payment_method, status: 'completed', completed_at: null })).toBeNull();
    }
  });

  it('a discount that takes the whole fare keeps the method and the ~0: the wait can add to it (R1-05)', () => {
    const free = { ...base, discount_amount_cup: 1544 };
    const says = (ride: Parameters<typeof ridePaymentView>[0]) => {
      const { main } = ridePaymentTexts(ridePaymentView(ride)!, false);
      return [main.key.replace('ride_payment.', ''), ...Object.values(main.values ?? {})];
    };
    expect(says(free)).toEqual(['before_cash', '0 CUP']);
    expect(says({ ...free, status: 'arrived_at_destination' })).toEqual(['arrived_cash', '0 CUP']);
    expect(says({ ...free, payment_method: 'tricicoin' })).toEqual(['before_tricicoin', '0 TriciCoin']);
    expect(says({ ...free, payment_method: 'mixed', wallet_ratio: 0.5 })).toEqual(['before_mixed', '0 CUP', '0 TriciCoin']);
    expect(says({ ...free, payment_method: 'corporate' })).toEqual(['before_corporate', '0 CUP']);
  });

  it('add_tip takes the tip from the balance: never in the cash nor the company figure', () => {
    const closed = { ...base, status: 'completed', final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 };
    expect(ridePaymentView(closed)).toMatchObject({ kind: 'cash', cashCup: 1544, walletTrc: 0, tipTrc: 100 });
    expect(ridePaymentView({ ...closed, payment_method: 'corporate' })).toMatchObject({ companyCup: 1544, tipTrc: 100 });
    // On a TriciCoin ride it is already in what came off the balance.
    expect(ridePaymentView({ ...closed, payment_method: 'tricicoin' })).toMatchObject({ walletTrc: 1644, tipTrc: 0 });
  });

  it('nothing to say for a canceled ride, an unknown method or a ride without a fare', () => {
    expect(ridePaymentView({ ...base, status: 'canceled' })).toBeNull();
    expect(ridePaymentView({ ...base, payment_method: 'stripe' })).toBeNull();
    expect(ridePaymentView({ ...base, payment_method: null })).toBeNull();
    expect(ridePaymentView({ ...base, estimated_fare_cup: 0, estimated_fare_trc: 0 })).toBeNull();
  });

  it('reads the CUP number: before 00379 the TriciCoin fields held USD cents (TG-102)', () => {
    const old = { ...base, payment_method: 'tricicoin', estimated_fare_trc: 158, final_fare_trc: 158 };
    expect(ridePaymentView(old)).toMatchObject({ kind: 'tricicoin', walletTrc: 1544 });
    expect(ridePaymentView({ ...old, payment_method: 'mixed', wallet_ratio: 0.6 })).toMatchObject({ walletTrc: 926, cashCup: 618 });
    expect(ridePaymentView({ ...old, status: 'completed', final_fare_cup: 1544, tip_amount: 100 })).toMatchObject({ walletTrc: 1644 });
  });

  it('mixed splits like complete_ride_and_pay, and clamps a bad ratio', () => {
    expect(ridePaymentView({ ...base, payment_method: 'mixed', wallet_ratio: 0.6 })).toMatchObject({ walletTrc: 926, cashCup: 618 });
    expect(ridePaymentView({ ...base, payment_method: 'mixed', wallet_ratio: null })).toMatchObject({ walletTrc: 0, cashCup: 1544 });
    expect(ridePaymentView({ ...base, payment_method: 'mixed', wallet_ratio: 3 })).toMatchObject({ walletTrc: 1544, cashCup: 0 });
  });

  it('a closed mixed ride reads the parts the server wrote, with the tip on the wallet side', () => {
    expect(
      ridePaymentView({
        ...base, status: 'completed', payment_method: 'mixed', final_fare_cup: 1544, final_fare_trc: 1544,
        wallet_amount_cup: 900, cash_amount_cup: 644, tip_amount: 50,
      }),
    ).toMatchObject({ fixed: true, kind: 'mixed', walletTrc: 950, cashCup: 644 });
  });

  it('a company ride: the company pays, the rider nothing', () => {
    expect(ridePaymentView({ ...base, payment_method: 'corporate' })).toMatchObject({ kind: 'corporate', companyCup: 1544, cashCup: 0, walletTrc: 0 });
  });

  it('a ride closed in cash says cash also while the row of an invite nobody accepted is still there', () => {
    const unanswered = { id: 's1', share_pct: 50, accepted_at: null, payment_status: 'pending' };
    const ride = { ...base, status: 'completed', payment_method: 'cash', is_split: true, final_fare_cup: 2500, final_fare_trc: 2500 };
    expect(ridePaymentView(ride, [unanswered])).toMatchObject({ kind: 'cash', cashCup: 2500, walletTrc: 0 });
    expect(ridePaymentView(ride, [unanswered])).toEqual(ridePaymentView(ride, []));
  });

  it('a closed split ride: the rider\'s own part, cash when an invitee\'s wallet fell short is theirs', () => {
    const view = ridePaymentView(
      {
        ...base, status: 'completed', payment_method: 'mixed', is_split: true,
        final_fare_cup: 1544, final_fare_trc: 1544, cash_amount_cup: 300,
      },
      [{ id: 's1', share_pct: 50, amount_trc: 772, payment_status: 'paid', accepted_at: '2026-12-01T10:00:00Z' }],
    );
    // The invitee paid all of their 772 from the wallet, so the 300 in cash is the rider's.
    expect(view).toMatchObject({ fixed: true, kind: 'mixed', cashCup: 300, walletTrc: 472 });
  });
});

describe('isChargedSplit', () => {
  it('an accepted or paid invite, never a pending one', () => {
    expect(isChargedSplit({ accepted_at: '2026-12-01T10:00:00Z', payment_status: 'pending' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'paid' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'pending' })).toBe(false);
  });
});

describe('ridePaymentTexts (the line the app and the web say)', () => {
  const view = (ride: Record<string, unknown>) => ridePaymentView({ ...base, ...ride })!;

  it('on the way: the method with "~" and the estimate note', () => {
    expect(ridePaymentTexts(view({}), false)).toEqual({
      main: { key: 'ride_payment.before_cash', values: { amount: formatCUP(1544) } },
      notes: [{ key: 'ride_payment.note_estimate' }],
    });
  });

  it('at the destination a passenger is told what to hand over; a delivery is not', () => {
    const arrived = view({ status: 'arrived_at_destination' });
    expect(ridePaymentTexts(arrived, false).main.key).toBe('ride_payment.arrived_cash');
    expect(ridePaymentTexts(arrived, false).notes).toEqual([{ key: 'ride_payment.note_estimate_end' }]);
    expect(ridePaymentTexts(arrived, true).main.key).toBe('ride_payment.before_cash');
  });

  it('a mixed ride at the destination: the cash, then what the balance pays', () => {
    const texts = ridePaymentTexts(view({ status: 'arrived_at_destination', payment_method: 'mixed', wallet_ratio: 0.5 }), false);
    expect(texts.main).toEqual({ key: 'ride_payment.arrived_mixed', values: { cash: formatCUP(772), wallet: formatTRC(772) } });
    expect(texts.notes.map((n) => n.key)).toEqual([
      'ride_payment.note_mixed_wallet',
      'ride_payment.note_wallet_short',
      'ride_payment.note_estimate_end',
    ]);
  });

  it('a closed cash ride with a tip from the balance: no "~", the tip apart', () => {
    const texts = ridePaymentTexts(view({ status: 'completed', final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 }), false);
    expect(texts).toEqual({
      main: { key: 'ride_payment.closed_cash', values: { amount: formatCUP(1544) } },
      notes: [{ key: 'ride_payment.note_tip_wallet', values: { amount: formatTRC(100) } }],
    });
  });

  it('a mixed ride with nothing on one side reads as the other method', () => {
    expect(shownRidePaymentKind(view({ payment_method: 'mixed', wallet_ratio: 1 }))).toBe('tricicoin');
    expect(shownRidePaymentKind(view({ payment_method: 'mixed', wallet_ratio: 0 }))).toBe('cash');
  });
});

describe('ridePaymentView rounds the wallet part like the server (TG-109)', () => {
  it('ROUND(100 × 0.145) is 15 in Postgres; Math.round alone gives 14', () => {
    const v = ridePaymentView({ ...base, payment_method: 'mixed', estimated_fare_cup: 100, estimated_fare_trc: 100, wallet_ratio: 0.145 })!;
    expect(v).toMatchObject({ walletTrc: 15, cashCup: 85 });
  });
});
