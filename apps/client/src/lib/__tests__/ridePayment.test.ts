import { describe, expect, it } from 'vitest';
import { formatCUP, formatTRC } from '@tricigo/utils';
import { ridePaymentPhase, ridePaymentView, riderFareText } from '../ridePayment';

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
    expect(ridePaymentView({ ...base, status: 'completed' })?.fixed).toBe(false);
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

describe('riderFareText', () => {
  it('in the unit the ride is paid in', () => {
    expect(riderFareText({ ...base, payment_method: 'tricicoin' })).toBe(formatTRC(1544));
    expect(riderFareText(base)).toBe(formatCUP(1544));
    expect(riderFareText({ ...base, payment_method: 'corporate', discount_amount_cup: 44 })).toBe(formatCUP(1500));
  });
});
