import { describe, expect, it } from 'vitest';
import { PAID_FARE_RIDES, readCup } from '@tricigo/screen-test/fare-rides';
import { driverPaymentPhase, driverPaymentView as view, validCommissionRate } from '../driverPayment';

const base = { estimated_fare_cup: 2600, discount_amount_cup: 0 };
/** The amounts of a view alone. What is known of each one, and so how it is said, is in paymentTable.screen.test.tsx. */
const driverPaymentView = (...args: Parameters<typeof view>) => {
  const v = view(...args);
  return v && {
    phase: v.phase, kind: v.kind, fixed: v.fixed, fareCup: v.fare.cup, cashCup: v.cash.cup, walletCup: v.wallet.cup,
    commissionCup: v.commission.cup, subsidyCup: v.subsidy.cup, netCup: v.net.cup,
  };
};
/** What the server recorded about a charged ride: its commission and no subsidy. */
const money = (commissionCup: number | null, subsidyCup: number | null = 0) => ({ commissionCup, commissionRate: 0.15, subsidyCup });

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
      fareCup: 2600, cashCup: 2600, walletCup: 0, commissionCup: 390, subsidyCup: 0, netCup: 2210,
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

  it('corporate: nothing in cash, the company pays, and no commission before the charge: its rate may not be the general one', () => {
    const v = driverPaymentView({ ...base, status: 'driver_en_route', payment_method: 'corporate' }, 0.15)!;
    expect(v).toMatchObject({ kind: 'corporate', cashCup: 0, walletCup: 0, commissionCup: null, netCup: 2210 });
  });

  it('an offer still searching is the offer phase', () => {
    expect(driverPaymentView({ ...base, status: 'searching', payment_method: 'cash' }, 0.15)?.phase).toBe('offer');
  });

  it('a promo code: the rider pays less in cash and TriciGo covers the driver (00481)', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650, promo_code_id: 'promo-1' },
      0.15,
    )!;
    // Rider pays 1950; commission ROUND(1950 × 0.15) = 293; earnings 1657.
    // Without the promo the driver keeps 2600 − 390 = 2210, so TriciGo adds 553.
    expect(v).toMatchObject({ fareCup: 1950, cashCup: 1950, commissionCup: 293, subsidyCup: 553, netCup: 2210 });
    expect(v.cashCup! - v.commissionCup! + v.subsidyCup!).toBe(v.netCup);
  });

  it('a partner-place discount is covered like a promo (00560)', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 300, partner_discount_cup: 300 },
      0.15,
    )!;
    // Rider pays 2300, commission 345, earnings 1955; without the discount: 2600 − 390 = 2210.
    expect(v).toMatchObject({ fareCup: 2300, commissionCup: 345, subsidyCup: 255, netCup: 2210 });
  });

  it('a discount with neither a code nor a place is not paid back (00560)', () => {
    const v = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 650 },
      0.15,
    )!;
    expect(v).toMatchObject({ fareCup: 1950, commissionCup: 293, subsidyCup: 0, netCup: 1657 });
  });

  it('a discount that takes the whole fare still shows what stays', () => {
    const v = driverPaymentView(
      { status: 'searching', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 2600, promo_code_id: 'promo-1' },
      0.15,
    )!;
    expect(v).toMatchObject({ fareCup: 0, cashCup: 0, commissionCup: 0, subsidyCup: 2210, netCup: 2210 });
  });

  it('rounds like Postgres, not like a double', () => {
    expect(driverPaymentView({ status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 100 }, 0.145)?.commissionCup).toBe(15);
    const mixed = driverPaymentView({ status: 'in_progress', payment_method: 'mixed', estimated_fare_cup: 90, wallet_ratio: 0.35 }, 0.15)!;
    expect(mixed.walletCup).toBe(32);
  });

  it('the shared-ride discount is not covered; a promo on top is, from the shared price', () => {
    const shared = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 462, shared_ride_discount_cup: 462 },
      0.15,
    )!;
    expect(shared).toMatchObject({ fareCup: 2138, subsidyCup: 0, commissionCup: 321, netCup: 1817 });
    const both = driverPaymentView(
      { status: 'in_progress', payment_method: 'cash', estimated_fare_cup: 2600, discount_amount_cup: 1112, shared_ride_discount_cup: 462, promo_code_id: 'promo-1' },
      0.15,
    )!;
    // Rider pays 1488, commission 223, earnings 1265; without the promo: 2138 − 321 = 1817.
    expect(both).toMatchObject({ fareCup: 1488, commissionCup: 223, subsidyCup: 552, netCup: 1817 });
  });

  it('ignores the tip and the wait until the server fixes the fare', () => {
    const v = driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash', tip_amount: 200, wait_time_charge_cup: 300 }, 0.15)!;
    expect(v).toMatchObject({ fareCup: 2600, netCup: 2210 });
  });

  it('uses the configured rate, and 15 % when the config is broken', () => {
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0.1)?.commissionCup).toBe(260);
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0)?.commissionCup).toBe(390);
  });

  it('without a rate only the fare and the cash are known', () => {
    expect(driverPaymentView({ ...base, status: 'completed', completed_at: '2026-12-26T10:00:00Z', payment_method: 'cash' }, null))
      .toMatchObject({ fixed: false, cashCup: 2600, commissionCup: null, subsidyCup: null, netCup: null });
  });

  it('a ride closed without a charge says nothing to collect (00187, R1-03 of TG-109)', () => {
    expect(driverPaymentView({ ...base, status: 'completed', completed_at: null, payment_method: 'cash' }, 0.15)).toBeNull();
  });

  it('ignores what the server recorded until the ride is charged', () => {
    expect(driverPaymentView({ ...base, status: 'in_progress', payment_method: 'cash' }, 0.15, money(1, 999)))
      .toMatchObject({ commissionCup: 390, subsidyCup: 0, netCup: 2210 });
  });
});

describe('driverPaymentView — fixed', () => {
  // The same rides, and the same amounts written by hand, as the trip's lines, the PDF and the e-mail (TG-36).
  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s: the amounts of every other screen', (_, c) => {
    const driver = c.driver!;
    const commission = -readCup(driver.commission[1]);
    const v = driverPaymentView(c.ride, 0.99, { commissionCup: commission, commissionRate: 0.15, subsidyCup: driver.subsidyCup })!;
    expect(v).toMatchObject({
      phase: 'closed', fixed: true, fareCup: readCup(driver.fare), commissionCup: commission, subsidyCup: driver.subsidyCup, netCup: readCup(driver.keeps),
    });
    expect(v.cashCup).toBe(c.ride.payment_method === 'cash' ? c.ride.final_fare_cup : c.ride.payment_method === 'mixed' ? c.ride.cash_amount_cup : 0);
  });

  it('cash: what the server charged, wait included, with its commission and the tip', () => {
    const v = driverPaymentView(
      { ...base, status: 'completed', payment_method: 'cash', final_fare_cup: 2900, wait_time_charge_cup: 300, tip_amount: 100 },
      0.15,
      money(435),
    )!;
    expect(v).toMatchObject({ fixed: true, fareCup: 2900, cashCup: 2900, commissionCup: 435, netCup: 2565 });
  });

  it('while the commission was not read there is none, and no net: never one from the rate', () => {
    const ride = { ...base, status: 'completed', payment_method: 'cash', final_fare_cup: 2600 };
    for (const unread of [undefined, null, money(null)]) {
      expect(driverPaymentView(ride, 0.15, unread)).toMatchObject({ fixed: true, cashCup: 2600, commissionCup: null, netCup: null });
    }
  });

  it('a TriciCoin ride the balance could not cover closes as mixed with the cash part from the server', () => {
    const v = driverPaymentView(
      { ...base, status: 'completed', payment_method: 'mixed', final_fare_cup: 2600, wallet_amount_cup: 800, cash_amount_cup: 1800, wallet_ratio: 1 },
      0.15,
      money(390),
    )!;
    expect(v).toMatchObject({ kind: 'mixed', cashCup: 1800, walletCup: 800, netCup: 2210 });
  });

  it('a mixed ride whose two parts are not on the row yet does not say there is no cash', () => {
    const ride = { ...base, status: 'completed', payment_method: 'mixed', final_fare_cup: 2600, wallet_amount_cup: 0, cash_amount_cup: 0 };
    expect(driverPaymentView(ride, 0.15, money(390))).toMatchObject({ cashCup: null, walletCup: null, netCup: 2210 });
    // Nothing read at all: there is nothing to say yet.
    expect(driverPaymentView(ride, 0.15)).toBeNull();
  });

  it('the subsidy is the one the server paid, and without it what stays is not known', () => {
    const ride = { ...base, status: 'completed', payment_method: 'cash', discount_amount_cup: 650, final_fare_cup: 1950 };
    // The rate changed after the ride closed: the ledger says 600, the live rate would say 553.
    expect(driverPaymentView(ride, 0.15, money(293, 600))).toMatchObject({ subsidyCup: 600, netCup: 1950 - 293 + 600 });
    expect(driverPaymentView(ride, 0.15, money(293, 0))).toMatchObject({ subsidyCup: 0, netCup: 1950 - 293 });
    expect(driverPaymentView(ride, 0.15, money(293, null))).toMatchObject({ cashCup: 1950, commissionCup: 293, subsidyCup: null, netCup: null });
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

describe('a shipment of the business pilot keeps its own commission (TG-447)', () => {
  const shipment = { status: 'accepted', payment_method: 'corporate', ride_mode: 'cargo', corporate_account_id: 'c1', estimated_fare_cup: 2500 };

  it('says what the server says stays, not the general commission', () => {
    expect(driverPaymentView({ ...shipment, driver_share_cup: 1700 }, 0.15))
      .toMatchObject({ cashCup: 0, commissionCup: null, subsidyCup: 0, netCup: 1700 });
  });

  it('once the server says it is not of the pilot (null), it is any other company ride', () => {
    expect(driverPaymentView({ ...shipment, driver_share_cup: null }, 0.15)?.netCup).toBe(2125);
  });

  // R1-02 (Codex, second round on #1474): the general rate promised more than what stays.
  it.each(['searching', 'accepted'])('%s, and nobody said it yet: neither what stays nor a commission', (status) => {
    expect(driverPaymentView({ ...shipment, status }, 0.1)).toMatchObject({ fareCup: 2500, cashCup: 0, commissionCup: null, netCup: null });
  });

  it.each([
    ['a passenger of a company', { ride_mode: 'passenger' }],
    ['a personal shipment', { corporate_account_id: null, payment_method: 'cash' }],
  ])('%s does not wait for anybody', (_name, over) => {
    expect(driverPaymentView({ ...shipment, ...over }, 0.1)?.netCup).toBe(2250);
  });

  it('once charged, what was charged is what counts', () => {
    const view = driverPaymentView({ ...shipment, status: 'completed', completed_at: '2026-12-26T12:00:00Z', final_fare_cup: 2500, driver_share_cup: 1700 }, 0.15,
      { commissionCup: 750, commissionRate: 0.3, subsidyCup: 0 });
    expect(view?.netCup).toBe(1750);
  });
});
