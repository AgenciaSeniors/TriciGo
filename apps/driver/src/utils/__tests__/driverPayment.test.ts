import { describe, expect, it } from 'vitest';
import { driverPaymentPhase, driverPaymentView, roundLikeServer, validCommissionRate } from '../driverPayment';

const base = { estimated_fare_cup: 2600, discount_amount_cup: 0, promo_code_id: null };

describe('driverPaymentPhase', () => {
  it('maps each status to its phase', () => {
    expect(driverPaymentPhase('searching')).toBe('offer');
    for (const s of ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress']) {
      expect(driverPaymentPhase(s)).toBe('before');
    }
    expect(driverPaymentPhase('arrived_at_destination')).toBe('arrived');
    expect(driverPaymentPhase('completed')).toBe('closed');
    expect(driverPaymentPhase('disputed')).toBe('closed');
    expect(driverPaymentPhase('canceled')).toBeNull();
    expect(driverPaymentPhase(undefined)).toBeNull();
  });
});

describe('validCommissionRate', () => {
  it('falls back to 15 % like the server for 0, negatives and 1 or more', () => {
    expect(validCommissionRate(0.12)).toBe(0.12);
    for (const bad of [0, -0.1, 1, 1.5, NaN, null, undefined]) {
      expect(validCommissionRate(bad as number)).toBe(0.15);
    }
  });
});

describe('driverPaymentView — estimate', () => {
  it('cash: collect the fare, 15 % commission, the rest stays', () => {
    const v = driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0.15)!;
    expect(v).toMatchObject({
      phase: 'before', kind: 'cash', fixed: false,
      fareCup: 2600, cashCup: 2600, walletCup: 0, commissionCup: 390, promoCup: 0, tipCup: 0, netCup: 2210,
    });
  });

  it('tricicoin: nothing in cash, the balance pays', () => {
    const v = driverPaymentView({ ...base, status: 'accepted', payment_method: 'tricicoin' }, 0.15)!;
    expect(v).toMatchObject({ kind: 'tricicoin', cashCup: 0, walletCup: 2600, commissionCup: 390, netCup: 2210 });
  });

  it('mixed: the cash part is what the balance does not pay', () => {
    const v = driverPaymentView({ ...base, status: 'arrived_at_destination', payment_method: 'mixed', wallet_ratio: 0.4 }, 0.15)!;
    expect(v).toMatchObject({ phase: 'arrived', kind: 'mixed', walletCup: 1040, cashCup: 1560, netCup: 2210 });
  });

  it('mixed with a ratio outside 0..1 is clamped', () => {
    const v = driverPaymentView({ ...base, status: 'in_progress', payment_method: 'mixed', wallet_ratio: 5 }, 0.15)!;
    expect(v).toMatchObject({ walletCup: 2600, cashCup: 0 });
  });

  it('corporate: nothing in cash, the company pays', () => {
    const v = driverPaymentView({ ...base, status: 'driver_en_route', payment_method: 'corporate' }, 0.15)!;
    expect(v).toMatchObject({ kind: 'corporate', cashCup: 0, walletCup: 0, commissionCup: 390, netCup: 2210 });
  });

  it('an offer still searching is the offer phase', () => {
    expect(driverPaymentView({ ...base, status: 'searching', payment_method: 'cash' }, 0.15)?.phase).toBe('offer');
  });

  it('a promo code: the rider pays less in cash and TriciGo covers the driver (00481)', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'p1' },
      0.15,
    )!;
    // Rider pays 1950; commission ROUND(1950 × 0.15) = 293; earnings 1657.
    // Without the promo the driver keeps 2600 − 390 = 2210, so TriciGo adds 553.
    expect(v).toMatchObject({ fareCup: 1950, cashCup: 1950, commissionCup: 293, promoCup: 553, netCup: 2210 });
    expect(v.cashCup - v.commissionCup + v.promoCup).toBe(v.netCup);
  });

  it('a partner-place discount is covered like a promo (00560)', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 300, promo_code_id: null, partner_discount_cup: 300 },
      0.15,
    )!;
    // Rider pays 2300, commission 345, earnings 1955; without the discount: 2600 − 390 = 2210.
    expect(v).toMatchObject({ fareCup: 2300, commissionCup: 345, promoCup: 255, netCup: 2210 });
  });

  it('a discount with neither a promo code nor a partner amount is not covered', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 300, promo_code_id: null, partner_discount_cup: 0 },
      0.15,
    )!;
    expect(v).toMatchObject({ fareCup: 2300, promoCup: 0, commissionCup: 345, netCup: 1955 });
  });

  it('a discount that takes the whole fare still shows what stays', () => {
    const v = driverPaymentView(
      { status: 'searching', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 2600, promo_code_id: 'p1' },
      0.15,
    )!;
    expect(v).toMatchObject({ fareCup: 0, cashCup: 0, commissionCup: 0, promoCup: 2210, netCup: 2210 });
  });

  it('rounds like Postgres, not like a double', () => {
    expect(roundLikeServer(100 * 0.145)).toBe(15);
    expect(driverPaymentView({ status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 100 }, 0.145)?.commissionCup).toBe(15);
    const mixed = driverPaymentView({ status: 'in_progress', payment_method: 'mixed', estimated_fare_cup: 90, wallet_ratio: 0.35 }, 0.15)!;
    expect(mixed.walletCup).toBe(32);
  });

  it('the shared-ride discount is not covered; a promo on top is, from the shared price', () => {
    const shared = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 462, shared_ride_discount_cup: 462, promo_code_id: null },
      0.15,
    )!;
    expect(shared).toMatchObject({ fareCup: 2138, promoCup: 0, commissionCup: 321, netCup: 1817 });
    const both = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 1112, shared_ride_discount_cup: 462, promo_code_id: 'p1' },
      0.15,
    )!;
    // Rider pays 1488, commission 223, earnings 1265; without the promo: 2138 − 321 = 1817.
    expect(both).toMatchObject({ fareCup: 1488, commissionCup: 223, promoCup: 552, netCup: 1817 });
  });

  it('ignores the tip and the wait until the server fixes the fare', () => {
    const v = driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash', tip_amount: 200, wait_time_charge_cup: 300 }, 0.15)!;
    expect(v).toMatchObject({ tipCup: 0, fareCup: 2600, netCup: 2210 });
  });

  it('uses the configured rate, and 15 % when the config is broken', () => {
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0.1)?.commissionCup).toBe(260);
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0)?.commissionCup).toBe(390);
  });
});

describe('driverPaymentView — fixed', () => {
  it('cash: what the server charged, wait included, with its commission and the tip', () => {
    const v = driverPaymentView(
      { ...base, status: 'completed', payment_method: 'cash', final_fare_cup: 2900, wait_time_charge_cup: 300, commission_amount: 435, tip_amount: 100 },
      0.15,
    )!;
    expect(v).toMatchObject({ fixed: true, fareCup: 2900, cashCup: 2900, commissionCup: 435, tipCup: 100, netCup: 2565 });
  });

  it('without the server commission it uses the rate, and says it is not exact', () => {
    const v = driverPaymentView({ ...base, status: 'completed', payment_method: 'cash', final_fare_cup: 2600 }, 0.15)!;
    expect(v).toMatchObject({ fixed: true, commissionExact: false, commissionCup: 390 });
    const exact = driverPaymentView({ ...base, status: 'completed', payment_method: 'cash', final_fare_cup: 2600, commission_amount: 390 }, 0.15)!;
    expect(exact.commissionExact).toBe(true);
  });

  it('a TriciCoin ride the balance could not cover closes as mixed with the cash part from the server', () => {
    const v = driverPaymentView(
      { ...base, status: 'completed', payment_method: 'mixed', final_fare_cup: 2600, wallet_amount_cup: 800, cash_amount_cup: 1800, wallet_ratio: 1 },
      0.15,
    )!;
    expect(v).toMatchObject({ kind: 'mixed', cashCup: 1800, walletCup: 800, netCup: 2210 });
  });

  it('a promo ride with wait: the cover counts the wait like the server', () => {
    const v = driverPaymentView(
      {
        status: 'completed', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'p1',
        final_fare_cup: 2250, wait_time_charge_cup: 300, commission_amount: 338,
      },
      0.15,
    )!;
    // Earnings 1912; without the promo: 2900 − 435 = 2465 → cover 553.
    expect(v).toMatchObject({ cashCup: 2250, commissionCup: 338, promoCup: 553, netCup: 2465 });
  });

  it('what the server paid for the discount wins over the recomputation', () => {
    // The rate changed after the ride closed: the ledger says 600, the live rate would say 553.
    const v = driverPaymentView(
      {
        status: 'completed', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'p1',
        final_fare_cup: 1950, commission_amount: 293, discount_cover_cup: 600,
      },
      0.15,
    )!;
    expect(v).toMatchObject({ promoCup: 600, coverExact: true, netCup: 1950 - 293 + 600 });
  });

  it('a paid cover of 0 is exact, and an unread one is recomputed', () => {
    const ride = {
      status: 'completed', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'p1',
      final_fare_cup: 1950, commission_amount: 293,
    };
    expect(driverPaymentView({ ...ride, discount_cover_cup: 0 }, 0.15)).toMatchObject({ promoCup: 0, coverExact: true });
    expect(driverPaymentView({ ...ride, discount_cover_cup: null }, 0.15)).toMatchObject({ promoCup: 553, coverExact: false });
  });

  it('before the close a cover from the ledger is ignored: nothing was paid yet', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'p1', discount_cover_cup: 999 },
      0.15,
    )!;
    expect(v).toMatchObject({ promoCup: 553, coverExact: false });
  });

  it('a disputed ride the server charged keeps its figures; one never charged has none', () => {
    expect(driverPaymentView({ ...base, status: 'disputed', payment_method: 'cash', final_fare_cup: 2600 }, 0.15)?.fixed).toBe(true);
    expect(driverPaymentView({ ...base, status: 'disputed', payment_method: 'cash' }, 0.15)).toBeNull();
  });
});

describe('driverPaymentView — nothing to say', () => {
  it('a canceled ride, an unknown method or no fare', () => {
    expect(driverPaymentView({ ...base, status: 'canceled', payment_method: 'cash' }, 0.15)).toBeNull();
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'tropipay' }, 0.15)).toBeNull();
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: null }, 0.15)).toBeNull();
    expect(driverPaymentView({ status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 0 }, 0.15)).toBeNull();
    expect(driverPaymentView({ status: 'in_progress', payment_method: 'cash', estimated_fare_cup: null }, 0.15)).toBeNull();
  });
});
