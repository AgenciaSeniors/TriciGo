import { describe, expect, it } from 'vitest';
import { FARE_RIDES, PAID_FARE_RIDES, readCup, sumRead } from '../../../screen-test/src/fareRides';
import {
  driverExpectedFare,
  driverRideAmount,
  driverFare,
  driverFareRows,
  fareLineAmount,
  fareLinePhrase,
  fareReasonPhrases,
  QUOTE_TTL_MINUTES,
  quoteFareBreakdown,
  rideCharge,
  rideFareBreakdown,
  rideFareLines,
  rideFareRecord,
  sayDriverFare,
  sayFare,
  type FareBreakdown,
} from '../farePresentation';
import { pricingClock } from '../fareCalculator';
import { cubaTimeZone } from '../date';
import { RIDE_CONFIG } from '../ride-config';

function bookedAt(ride: { created_at: string; is_scheduled: boolean }): string | null {
  return ride.is_scheduled ? null : pricingClock(new Date(ride.created_at), cubaTimeZone(ride.created_at)).hhmm;
}

function read(breakdown: FareBreakdown) {
  return {
    lines: breakdown.lines.map((line) => [sayFare('es', fareLinePhrase(line)), fareLineAmount(line)]),
    reasons: fareReasonPhrases(breakdown.reasons).map((phrase) => sayFare('es', phrase)),
  };
}

const sum = (breakdown: FareBreakdown) => breakdown.lines.reduce((total, line) => total + line.cup, 0);

describe.each(FARE_RIDES)('the price of a ride: $name (TG-36)', ({ ride, snapshots, stops, lines, total, reasons }) => {
  const record = rideFareRecord({ snapshots, raiseCup: ride.fare_raise_cup, hasStops: stops.length > 0, bookedAt: bookedAt(ride) });
  const breakdown = rideFareBreakdown(ride, record);

  it('says the lines and the reasons', () => {
    expect(read(breakdown)).toEqual({ lines, reasons });
  });

  it('adds up to what was charged', () => {
    expect(breakdown.totalCup).toBe(rideCharge(ride).cup);
    expect(breakdown.totalCup).toBe(total === null ? 0 : readCup(total));
    if (total !== null) {
      expect(sum(breakdown)).toBe(breakdown.totalCup);
      expect(sumRead(lines)).toBe(readCup(total));
    }
  });

  it('still adds up without the snapshots (no network)', () => {
    const alone = rideFareBreakdown(ride, null);
    expect(alone.totalCup).toBe(breakdown.totalCup);
    if (total !== null) expect(sum(alone)).toBe(alone.totalCup);
  });
});

describe('rideFareLines', () => {
  const ride = { estimated_fare_cup: 2000, discount_amount_cup: 500, final_fare_cup: null };

  it('before the end takes only the discount off: no waiting, no tip', () => {
    expect(rideFareLines({ ...ride, wait_time_charge_cup: 200, tip_amount: 100 }, false, null)).toEqual([
      { key: 'trip', cup: 2000 },
      { key: 'discount', cup: -500 },
    ]);
  });

  it('a discount that covers the whole fare leaves only the waiting', () => {
    const lines = rideFareLines({ estimated_fare_cup: 500, discount_amount_cup: 900, final_fare_cup: 200, wait_time_charge_cup: 200, wait_time_minutes: 7 }, true, null);
    expect(lines).toEqual([
      { key: 'trip', cup: 500 },
      { key: 'discount', cup: -500 },
      { key: 'wait', cup: 200, count: 7 },
    ]);
  });

  it('a ride with no fare at all is one line of 0', () => {
    expect(rideFareLines({}, false, null)).toEqual([{ key: 'trip', cup: 0 }]);
    expect(rideFareLines({ final_fare_cup: 0, estimated_fare_cup: 0 }, true, null)).toEqual([{ key: 'trip', cup: 0 }]);
  });

  it('never shows a stop or a raise larger than the fare', () => {
    const lines = rideFareLines({ estimated_fare_cup: 1000, fare_raise_cup: 1500, fare_raise_pct: 50 }, false, { stopsCup: 800, companyRate: false, zone: null, band: null });
    expect(lines.reduce((total, line) => total + line.cup, 0)).toBe(1000);
    expect(lines.every((line) => line.cup >= 0)).toBe(true);
  });

  it('broken numbers count as nothing', () => {
    expect(rideFareLines({ estimated_fare_cup: Number.NaN, discount_amount_cup: -20 }, false, null)).toEqual([{ key: 'trip', cup: 0 }]);
  });
});

describe('rideFareRecord says only what is certain', () => {
  const estimate = {
    snapshot_type: 'estimate', total: 9000, surge_multiplier: 1, pre_waypoints_total: 7484,
    rule: { time_window_start: '12:00:00', time_window_end: '18:00:00' },
  };

  it('no stops line once the ride has no stops: the column stays set', () => {
    expect(rideFareRecord({ snapshots: [estimate], raiseCup: 0, hasStops: false, bookedAt: '13:00' }).stopsCup).toBe(0);
  });

  it('the raise is not part of the stops', () => {
    expect(rideFareRecord({ snapshots: [{ ...estimate, total: 10800 }], raiseCup: 1800, hasStops: true, bookedAt: '13:00' }).stopsCup).toBe(1516);
  });

  it('the band is not said in its first five minutes, when the quote can be from the one before', () => {
    const band = (bookedAt: string | null) => rideFareRecord({ snapshots: [estimate], raiseCup: 0, hasStops: false, bookedAt }).band;
    expect(band('12:00')).toBeNull();
    expect(band('12:04')).toBeNull();
    expect(band('12:05')).toEqual({ from: '12:00', to: '18:00' });
    expect(band('17:59')).toEqual({ from: '12:00', to: '18:00' });
    expect(band(null)).toBeNull();
    expect(QUOTE_TTL_MINUTES * 60_000).toBe(RIDE_CONFIG.FARE_ESTIMATE_TTL_MS);
  });

  it('the band that starts at midnight counts its minutes across the day change', () => {
    const night = { ...estimate, rule: { time_window_start: '00:00:00', time_window_end: '06:00:00' } };
    const band = (bookedAt: string) => rideFareRecord({ snapshots: [night], raiseCup: 0, hasStops: false, bookedAt }).band;
    expect(band('00:03')).toBeNull();
    expect(band('00:06')).toEqual({ from: '00:00', to: '06:00' });
  });

  it('the zone is a reason when its minimum, with the weather, is the fare', () => {
    const zone = { name: 'Aeropuerto José Martí' };
    const record = (total: number, surge: number) => rideFareRecord({
      snapshots: [{ snapshot_type: 'estimate', total, surge_multiplier: surge, zone_min_fare: 24500, zone }],
      raiseCup: 0, hasStops: false, bookedAt: '13:00',
    }).zone;
    expect(record(24500, 1)).toBe(zone.name);
    expect(record(41650, 1.7)).toBe(zone.name);
    expect(record(26000, 1)).toBeNull();
  });

  it('nothing is known without the estimate snapshot', () => {
    expect(rideFareRecord({ snapshots: [], raiseCup: 0, hasStops: true, bookedAt: '13:00' }))
      .toEqual({ stopsCup: 0, companyRate: false, zone: null, band: null });
  });
});

describe('quoteFareBreakdown: the same lines before booking', () => {
  it('a stop and a promotion', () => {
    const quote = quoteFareBreakdown(
      { estimated_fare_cup: 9000, stops_surcharge_cup: 1516, pricing_band: { from: '06:00', to: '12:00' } },
      { promoCup: 299 },
    );
    expect(read(quote)).toEqual({
      lines: [['Tarifa del viaje', '7,484 CUP'], ['Recargo por paradas', '+1,516 CUP'], ['Descuento', '-299 CUP']],
      reasons: ['Precio de la franja de 06:00 a 12:00 (hora de Cuba)'],
    });
    expect(quote.totalCup).toBe(8701);
    expect(sum(quote)).toBe(8701);
  });

  it('two discounts never take more than the fare without the stops (00633)', () => {
    const quote = quoteFareBreakdown({ estimated_fare_cup: 2500, stops_surcharge_cup: 500 }, { promoCup: 1800, shareCup: 420 });
    expect(quote.lines).toEqual([
      { key: 'trip', cup: 2000 },
      { key: 'stops', cup: 500 },
      { key: 'discount', cup: -1800 },
      { key: 'share', cup: -200 },
    ]);
    expect(quote.totalCup).toBe(500);
  });

  it('says the airport minimum instead of the plain minimum, and the weather', () => {
    const quote = quoteFareBreakdown({ estimated_fare_cup: 41650, surge_multiplier: 1.7, min_fare_applied: true, pricing_zone_name: 'Aeropuerto José Martí' });
    expect(read(quote).reasons).toEqual(['Tarifa mínima de zona: Aeropuerto José Martí', 'Incluye ×1.7 por mal tiempo']);
    expect(read(quoteFareBreakdown({ estimated_fare_cup: 1250, min_fare_applied: true })).reasons).toEqual(['Se aplicó la tarifa mínima']);
  });
});

describe("the driver's side of a charged ride", () => {
  const money = (c: (typeof PAID_FARE_RIDES)[number]) => {
    const final = c.snapshots.find((s) => s.snapshot_type === 'final')!;
    return { commissionCup: final.commission_amount, commissionRate: final.commission_rate, subsidyCup: c.driver!.subsidyCup };
  };

  it.each(PAID_FARE_RIDES.map((c) => [c.name, c] as const))('%s: what is charged and what is left', (_, c) => {
    const fare = driverFare(c.ride, money(c));
    const rows = driverFareRows(fare).map((row) => [sayDriverFare('es', row), row.amount]);
    expect(rows).toContainEqual(['Tarifa total', c.driver!.fare]);
    expect(rows).toContainEqual(c.driver!.commission);
    expect(fare.keepsCup).toBe(readCup(c.driver!.keeps));
    expect(fare.tripCup + fare.waitCup).toBe(fare.fareCup);
    expect(fare.fareCup - fare.commissionCup! + fare.tipCup + fare.subsidyCup).toBe(fare.keepsCup);
  });

  it('what could not be read is left out, and nothing is worked out from it', () => {
    const c = PAID_FARE_RIDES.find((r) => r.name === 'with a promotion, in TriciCoin')!;
    const noCommission = driverFare(c.ride, { ...money(c), commissionCup: null });
    expect(noCommission.keepsCup).toBeNull();
    expect(driverFareRows(noCommission).map((row) => row.word)).toEqual(['trip_fare', 'total_fare', 'promo_subsidy']);
    expect(driverFare(c.ride, { ...money(c), subsidyCup: null }).keepsCup).toBeNull();
  });

  it('says the waiting without minutes when they are not known, and the amounts in TriciCoin when asked', () => {
    const fare = driverFare({ final_fare_cup: 2200, wait_time_charge_cup: 200 }, { commissionCup: 330, commissionRate: null, subsidyCup: 0 });
    expect(driverFareRows(fare, 'TriciCoin').map((row) => [sayDriverFare('en', row), row.amount])).toEqual([
      ['Trip fare', '2,000 TriciCoin'], ['Waiting charge', '+200 TriciCoin'], ['Total fare', '2,200 TriciCoin'], ['TriciGo commission', '-330 TriciCoin'],
    ]);
  });
});

describe('driverRideAmount: an amount of a ride for its driver, in the currency it reaches them in', () => {
  it.each([
    ['tricicoin', '2,500 TriciCoin'], ['cash', '2,500 CUP'], ['mixed', '2,500 CUP'], ['corporate', '2,500 TriciCoin'], [undefined, '2,500 CUP'],
  ])('%s', (payment_method, said) => {
    expect(driverRideAmount({ payment_method }, 2500)).toBe(said);
  });
});

describe('driverExpectedFare: what a ride should leave, before it is charged', () => {
  const settled = PAID_FARE_RIDES.filter(({ ride }) =>
    !ride.wait_time_charge_cup && !ride.tip_amount && !ride.corporate_account_id && ride.final_fare_cup === ride.estimated_fare_cup - ride.discount_amount_cup);

  it.each(settled.map((c) => [c.name, c] as const))('%s: the same amounts the driver reads at the end', (_, c) => {
    const expected = driverExpectedFare(c.ride, 0.15);
    expect(expected.fareCup).toBe(readCup(c.driver!.fare));
    expect(expected.commissionCup).toBe(-readCup(c.driver!.commission[1]));
    expect(expected.subsidyCup).toBe(c.driver!.subsidyCup);
    expect(expected.keepsCup).toBe(readCup(c.driver!.keeps));
    expect(expected.coveredCup).toBe(c.ride.discount_amount_cup - c.ride.shared_ride_discount_cup);
  });

  it('covers a promotion, a shared ride and both', () => {
    expect(settled.map((c) => c.name)).toEqual(expect.arrayContaining(['with a promotion, in TriciCoin', 'shared ride']));
    expect(driverExpectedFare({ estimated_fare_cup: 2000, discount_amount_cup: 720, shared_ride_discount_cup: 420, promo_code_id: 'promo-1' }, 0.15))
      .toEqual({ fareCup: 1280, commissionCup: 192, subsidyCup: 255, keepsCup: 1343, coveredCup: 300 });
  });

  it('rounds the commission as Postgres does: 100 x 0.145 is 15, not 14 (TG-109)', () => {
    expect(driverExpectedFare({ estimated_fare_cup: 100 }, 0.145)).toMatchObject({ commissionCup: 15, keepsCup: 85 });
  });

  // complete_ride_and_pay (00560) pays the driver back only for a code or a partner place. The card used to
  // promise any discount: a super admin deleting the promotion while the ride searches leaves one with neither.
  it.each([
    ['a promotion code', { promo_code_id: 'promo-1' }, { keepsCup: 1700, coveredCup: 500 }],
    ['a partner place', { partner_discount_cup: 500 }, { keepsCup: 1700, coveredCup: 500 }],
    ['neither', {}, { keepsCup: 1275, coveredCup: 0 }],
    ['neither, as the server writes it', { promo_code_id: null, partner_discount_cup: 0 }, { keepsCup: 1275, coveredCup: 0 }],
  ])('a discount from %s', (_, from, left) => {
    expect(driverExpectedFare({ estimated_fare_cup: 2000, discount_amount_cup: 500, ...from }, 0.15)).toMatchObject({ fareCup: 1500, commissionCup: 225, ...left });
  });

  it('a ride with no amounts is 0, never NaN', () => {
    expect(driverExpectedFare({}, 0.15)).toEqual({ fareCup: 0, commissionCup: 0, subsidyCup: 0, keepsCup: 0, coveredCup: 0 });
  });
});
