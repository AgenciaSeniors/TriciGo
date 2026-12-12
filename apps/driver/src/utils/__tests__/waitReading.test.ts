// TG-96 point 13: the wait box says the free time left and counts on the clock it is given.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WAIT_RULES, waitRateAt, waitReading, waitRulesFrom, type WaitRateBand } from '../waitReading';

const AT = '2026-12-08T15:00:00.000Z';
const at = Date.parse(AT);

describe('waitReading', () => {
  it('waits for driver_arrived_at instead of counting from nothing', () => {
    expect(waitReading(null, 5, at)).toEqual({ kind: 'pending' });
    expect(waitReading('not a date', 5, at)).toEqual({ kind: 'pending' });
  });

  it('says the free time left', () => {
    expect(waitReading(AT, 5, at + 108_000)).toEqual({ kind: 'free', elapsed: '01:48', freeLeft: '03:12' });
  });

  it('counts the whole minutes past the free ones, the way the server does', () => {
    expect(waitReading(AT, 5, at + 5 * 60_000, 20)).toEqual({ kind: 'charging', elapsed: '05:00', pastFreeMinutes: 0, capReached: false });
    expect(waitReading(AT, 5, at + 7 * 60_000 + 30_000, 20)).toEqual({ kind: 'charging', elapsed: '07:30', pastFreeMinutes: 2, capReached: false });
  });

  it('says when the charged minutes reached the most the server charges (max_billable_wait_minutes)', () => {
    expect(waitReading(AT, 5, at + 24 * 60_000 + 59_000, 20)).toMatchObject({ pastFreeMinutes: 19, capReached: false });
    expect(waitReading(AT, 5, at + 25 * 60_000, 20)).toMatchObject({ pastFreeMinutes: 20, capReached: true });
    expect(waitReading(AT, 5, at + 45 * 60_000, 20)).toMatchObject({ pastFreeMinutes: 40, capReached: true });
    // A cap of 0: nothing is charged, from the first minute past the free ones.
    expect(waitReading(AT, 5, at + 5 * 60_000, 0)).toMatchObject({ kind: 'charging', capReached: true });
  });

  it('counts as the server does with free minutes it would not expect (GREATEST(0, wait - free))', () => {
    // A negative free_wait_minutes is a configuration error; the server then charges more minutes.
    expect(waitReading(AT, -2, at + 3 * 60_000, 20)).toMatchObject({ kind: 'charging', pastFreeMinutes: 5 });
    expect(waitReading(AT, 0, at + 30_000, 20)).toMatchObject({ kind: 'charging', pastFreeMinutes: 0 });
  });

  it('starts at 0 on a clock behind the server', () => {
    expect(waitReading(AT, 5, at - 30_000)).toEqual({ kind: 'free', elapsed: '00:00', freeLeft: '05:00' });
  });
});

describe('waitRulesFrom', () => {
  it('takes the service\'s free minutes and the platform\'s cap', () => {
    expect(waitRulesFrom(3, '10')).toMatchObject({ freeMinutes: 3, maxBillableMinutes: 10 });
    // platform_config.value is jsonb: a number, or a string with or without quotes.
    expect(waitRulesFrom(3, 10)).toMatchObject({ freeMinutes: 3, maxBillableMinutes: 10 });
    expect(waitRulesFrom(3, '"10"')).toMatchObject({ freeMinutes: 3, maxBillableMinutes: 10 });
  });

  it('rounds the cap and keeps it at 0 or more, as the server casts it', () => {
    expect(waitRulesFrom(5, '12.6')).toMatchObject({ freeMinutes: 5, maxBillableMinutes: 13 });
    expect(waitRulesFrom(5, '-4')).toMatchObject({ freeMinutes: 5, maxBillableMinutes: 0 });
  });

  it('falls back to the server\'s defaults (5 free, 20 charged) for what it cannot read', () => {
    expect(DEFAULT_WAIT_RULES).toEqual({ freeMinutes: 5, maxBillableMinutes: 20, serviceRate: undefined, bands: undefined });
    expect(waitRulesFrom(null, null)).toMatchObject({ freeMinutes: 5, maxBillableMinutes: 20 });
    expect(waitRulesFrom(undefined, 'abc')).toMatchObject({ freeMinutes: 5, maxBillableMinutes: 20 });
    expect(waitRulesFrom(Number.NaN, '')).toMatchObject({ freeMinutes: 5, maxBillableMinutes: 20 });
  });
});

// _wait_charge_for (00660, 00670): the rate is the one of the active pricing rule of the service
// whose time window (Cuba's clock, cuba_tz) and day hold the moment the wait started; without one,
// the service's per_wait_minute_rate_cup; without that, 0.
describe('waitRateAt', () => {
  const day: WaitRateBand = { rate: 79, start: '06:00:00', end: '18:00:00', days: null };
  const night: WaitRateBand = { rate: 0, start: '18:00:00', end: '06:00:00', days: null };
  // 2026-12-08 is a Tuesday; Cuba keeps summer time then (UTC-4, cuba_tz = America/Santo_Domingo).
  const at = (hhmmUtc: string) => `2026-12-08T${hhmmUtc}:00.000Z`;

  it('takes the band the wait started in, on Cuba\'s clock', () => {
    const rules = { ...DEFAULT_WAIT_RULES, serviceRate: 50, bands: [day, night] };
    expect(waitRateAt(rules, at('14:00'))).toBe(79); // 10:00 in Cuba
    expect(waitRateAt(rules, at('23:00'))).toBe(0); // 19:00 in Cuba: the night band, which wraps
    expect(waitRateAt(rules, at('09:59'))).toBe(0); // 05:59 in Cuba
    expect(waitRateAt(rules, at('10:00'))).toBe(79); // 06:00 in Cuba: the start is in, the end out
  });

  it('honours the band\'s days (0 is Sunday, as Postgres counts them)', () => {
    const tuesdayOnly: WaitRateBand = { rate: 120, start: null, end: null, days: [2] };
    const rules = { ...DEFAULT_WAIT_RULES, serviceRate: 50, bands: [tuesdayOnly] };
    expect(waitRateAt(rules, at('14:00'))).toBe(120);
    expect(waitRateAt(rules, '2026-12-09T14:00:00.000Z')).toBe(50); // Wednesday: the service's rate
  });

  it('falls back to the service\'s rate, then to 0', () => {
    expect(waitRateAt({ ...DEFAULT_WAIT_RULES, serviceRate: 50, bands: [] }, at('14:00'))).toBe(50);
    expect(waitRateAt({ ...DEFAULT_WAIT_RULES, serviceRate: null, bands: [] }, at('14:00'))).toBe(0);
  });

  it('compares at whole seconds exactly when the bands start and end at whole seconds', () => {
    const rules = { ...DEFAULT_WAIT_RULES, serviceRate: 0, bands: [{ rate: 79, start: '10:00:00', end: '11:00:00', days: null }] };
    // 09:59:59.999 in Cuba is before the band, as Postgres compares it; 10:00:00.001 is in it.
    expect(waitRateAt(rules, '2026-12-08T13:59:59.999Z')).toBe(0);
    expect(waitRateAt(rules, '2026-12-08T14:00:00.001Z')).toBe(79);
    expect(waitRateAt(rules, '2026-12-08T14:59:59.999Z')).toBe(79);
    expect(waitRateAt(rules, '2026-12-08T15:00:00.000Z')).toBe(0);
  });

  it('is not known when a band starts or ends inside a second: the app cannot compare as Postgres does', () => {
    // pricing_rules.time_window_* is a time column and may carry a fraction; the server compares it
    // with the arrival's microseconds (Codex, round 2 of tg78-driver-trip-v5).
    const fractional = { ...DEFAULT_WAIT_RULES, serviceRate: 0, bands: [{ rate: 79, start: '10:00:00.5', end: '11:00:00', days: null }] };
    expect(waitRateAt(fractional, '2026-12-08T14:00:00.100Z')).toBeNull();
    expect(waitRateAt({ ...fractional, bands: [{ rate: 79, start: '10:00:00', end: '11:00:00.250', days: null }] }, '2026-12-08T14:30:00.000Z')).toBeNull();
  });

  it('is not known while a read failed or the arrival time has not come', () => {
    expect(waitRateAt({ ...DEFAULT_WAIT_RULES, serviceRate: 50, bands: undefined }, at('14:00'))).toBeNull();
    expect(waitRateAt({ ...DEFAULT_WAIT_RULES, serviceRate: undefined, bands: [] }, at('14:00'))).toBeNull();
    expect(waitRateAt({ ...DEFAULT_WAIT_RULES, serviceRate: 50, bands: [] }, null)).toBeNull();
  });
});
