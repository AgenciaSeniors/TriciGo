// TG-96 point 13: the wait box says the server's rules, on the clock it is given, and nothing it
// does not know.
import { describe, expect, it } from 'vitest';
import {
  SERVER_WAIT_DEFAULTS,
  freeMinutesFrom,
  maxBillableFrom,
  waitBoxText,
  waitRateAt,
  waitReading,
  waitReadingFrom,
  type WaitRateBand,
  type WaitRules,
} from '../waitReading';

const AT = '2026-12-08T15:00:00.000Z';
const at = Date.parse(AT);

describe('waitReading', () => {
  it('waits for driver_arrived_at instead of counting from nothing', () => {
    expect(waitReading(null, 5, at, 20)).toEqual({ kind: 'pending' });
    expect(waitReading('not a date', 5, at, 20)).toEqual({ kind: 'pending' });
  });

  it('says the free time left', () => {
    expect(waitReading(AT, 5, at + 108_000, 20)).toEqual({ kind: 'free', elapsed: '01:48', freeLeft: '03:12' });
  });

  it('counts the whole minutes past the free ones, the way the server does', () => {
    expect(waitReading(AT, 5, at + 5 * 60_000, 20)).toEqual({ kind: 'charging', elapsed: '05:00', pastFreeMinutes: 0, capReached: false });
    expect(waitReading(AT, 5, at + 7 * 60_000 + 30_000, 20)).toEqual({ kind: 'charging', elapsed: '07:30', pastFreeMinutes: 2, capReached: false });
  });

  it('says when the charged minutes reached the most the server charges (max_billable_wait_minutes)', () => {
    expect(waitReading(AT, 5, at + 24 * 60_000 + 59_000, 20)).toMatchObject({ pastFreeMinutes: 19, capReached: false });
    expect(waitReading(AT, 5, at + 25 * 60_000, 20)).toMatchObject({ pastFreeMinutes: 20, capReached: true });
    expect(waitReading(AT, 5, at + 45 * 60_000, 20)).toMatchObject({ pastFreeMinutes: 40, capReached: true });
    expect(waitReading(AT, 5, at + 5 * 60_000, 0)).toMatchObject({ kind: 'charging', capReached: true });
  });

  it('does not say the cap was reached when the cap is not known', () => {
    expect(waitReading(AT, 3, at + 25 * 60_000, undefined)).toEqual({ kind: 'charging', elapsed: '25:00', pastFreeMinutes: 22, capReached: null });
  });

  it('counts without free or charged minutes when the free minutes are not known', () => {
    expect(waitReading(AT, undefined, at + 8 * 60_000, 20)).toEqual({ kind: 'unknown', elapsed: '08:00' });
  });

  it('counts as the server does with free minutes it would not expect (GREATEST(0, wait - free))', () => {
    // A negative free_wait_minutes is a configuration error; the server then charges more minutes.
    expect(waitReading(AT, -2, at + 3 * 60_000, 20)).toMatchObject({ kind: 'charging', pastFreeMinutes: 5 });
    expect(waitReading(AT, 0, at + 30_000, 20)).toMatchObject({ kind: 'charging', pastFreeMinutes: 0 });
  });

  it('starts at 0 on a clock behind the server', () => {
    expect(waitReading(AT, 5, at - 30_000, 20)).toEqual({ kind: 'free', elapsed: '00:00', freeLeft: '05:00' });
  });
});

describe('freeMinutesFrom and maxBillableFrom (values the app did read)', () => {
  it('takes the service\'s free minutes, and the server\'s 5 when the service has none', () => {
    expect(freeMinutesFrom(3)).toBe(3);
    expect(freeMinutesFrom(null)).toBe(5);
    expect(freeMinutesFrom(undefined)).toBe(5);
  });

  it('reads the cap as get_platform_config_numeric does: jsonb number or string, else 20', () => {
    expect(maxBillableFrom('10')).toBe(10);
    expect(maxBillableFrom(10)).toBe(10);
    expect(maxBillableFrom('"10"')).toBe(10);
    // A missing row, or a value that is not a number: the server's fallback.
    expect(maxBillableFrom(null)).toBe(20);
    expect(maxBillableFrom('abc')).toBe(20);
  });

  it('rounds the cap and keeps it at 0 or more, as _wait_charge_for casts it', () => {
    expect(maxBillableFrom('12.6')).toBe(13);
    expect(maxBillableFrom('-4')).toBe(0);
  });

  it('are the server\'s own defaults', () => {
    expect(SERVER_WAIT_DEFAULTS).toEqual({ freeMinutes: 5, maxBillableMinutes: 20 });
  });
});

// _wait_charge_for (00660, 00670): the rate is the one of the active pricing rule of the service
// whose time window (Cuba's clock, cuba_tz) and day hold the moment the wait started; without one,
// the service's per_wait_minute_rate_cup; without that, 0.
describe('waitRateAt', () => {
  const day: WaitRateBand = { rate: 79, start: '06:00:00', end: '18:00:00', days: null };
  const night: WaitRateBand = { rate: 0, start: '18:00:00', end: '06:00:00', days: null };
  // 2026-12-08 is a Tuesday; Cuba keeps summer time then (UTC-4, cuba_tz = America/Santo_Domingo).
  const utc = (hhmm: string) => `2026-12-08T${hhmm}:00.000Z`;

  it('takes the band the wait started in, on Cuba\'s clock', () => {
    const rules: WaitRules = { serviceRate: 50, bands: [day, night] };
    expect(waitRateAt(rules, utc('14:00'))).toBe(79); // 10:00 in Cuba
    expect(waitRateAt(rules, utc('23:00'))).toBe(0); // 19:00 in Cuba: the night band, which wraps
    expect(waitRateAt(rules, utc('09:59'))).toBe(0); // 05:59 in Cuba
    expect(waitRateAt(rules, utc('10:00'))).toBe(79); // 06:00 in Cuba: the start is in, the end out
  });

  it('honours the band\'s days (0 is Sunday, as Postgres counts them)', () => {
    const tuesdayOnly: WaitRateBand = { rate: 120, start: null, end: null, days: [2] };
    const rules: WaitRules = { serviceRate: 50, bands: [tuesdayOnly] };
    expect(waitRateAt(rules, utc('14:00'))).toBe(120);
    expect(waitRateAt(rules, '2026-12-09T14:00:00.000Z')).toBe(50); // Wednesday: the service's rate
  });

  it('falls back to the service\'s rate, then to 0', () => {
    expect(waitRateAt({ serviceRate: 50, bands: [] }, utc('14:00'))).toBe(50);
    expect(waitRateAt({ serviceRate: null, bands: [] }, utc('14:00'))).toBe(0);
  });

  it('compares at whole seconds exactly when the bands start and end at whole seconds', () => {
    const rules: WaitRules = { serviceRate: 0, bands: [{ rate: 79, start: '10:00:00', end: '11:00:00', days: null }] };
    // 09:59:59.999 in Cuba is before the band, as Postgres compares it; 10:00:00.001 is in it.
    expect(waitRateAt(rules, '2026-12-08T13:59:59.999Z')).toBe(0);
    expect(waitRateAt(rules, '2026-12-08T14:00:00.001Z')).toBe(79);
    expect(waitRateAt(rules, '2026-12-08T14:59:59.999Z')).toBe(79);
    expect(waitRateAt(rules, '2026-12-08T15:00:00.000Z')).toBe(0);
  });

  it('is not known when a band starts or ends inside a second: the app cannot compare as Postgres does', () => {
    // pricing_rules.time_window_* is a time column and may carry a fraction; the server compares it
    // with the arrival's microseconds (Codex, round 2 of tg78-driver-trip-v5).
    const fractional: WaitRules = { serviceRate: 0, bands: [{ rate: 79, start: '10:00:00.5', end: '11:00:00', days: null }] };
    expect(waitRateAt(fractional, '2026-12-08T14:00:00.100Z')).toBeNull();
    expect(waitRateAt({ ...fractional, bands: [{ rate: 79, start: '10:00:00', end: '11:00:00.250', days: null }] }, '2026-12-08T14:30:00.000Z')).toBeNull();
  });

  it('is not known while a read failed or the arrival time has not come', () => {
    expect(waitRateAt({ serviceRate: 50 }, utc('14:00'))).toBeNull();
    expect(waitRateAt({ bands: [] }, utc('14:00'))).toBeNull();
    expect(waitRateAt({ serviceRate: 50, bands: [] }, null)).toBeNull();
  });
});

// What each row of the box says: only what the app knows (Codex, round 1 of tg78-driver-trip-v6).
describe('waitBoxText', () => {
  const known: WaitRules = { freeMinutes: 3, maxBillableMinutes: 40, serviceRate: 79, bands: [] };
  const keyOf = (r: WaitRules, reading: ReturnType<typeof waitReading>, rate: number | null) => {
    const text = waitBoxText(reading, r, rate);
    return { status: text.status.key, rule: text.rule.key, ruleParams: text.rule.params, tone: text.tone };
  };

  it('before the arrival time: the free minutes, or that the rules are loading', () => {
    expect(keyOf(known, { kind: 'pending' }, null)).toMatchObject({ status: 'trip.wait_starting', rule: 'trip.wait_first_free', ruleParams: { minutes: 3 } });
    expect(keyOf({}, { kind: 'pending' }, null)).toMatchObject({ status: 'trip.wait_starting', rule: 'trip.wait_rules_loading' });
  });

  it('without the free minutes: it counts and says the rules could not be loaded, nothing else', () => {
    expect(keyOf({}, { kind: 'unknown', elapsed: '08:00' }, null)).toEqual({
      status: 'trip.wait_rules_unavailable', rule: 'trip.wait_rules_retry', ruleParams: undefined, tone: 'neutral',
    });
  });

  it('a known cap and rate: charged up to the cap, and when it is reached', () => {
    expect(keyOf(known, { kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, 79)).toMatchObject({ rule: 'trip.wait_then_charged', ruleParams: { max: 40, rate: '79 CUP' }, tone: 'free' });
    expect(keyOf(known, { kind: 'charging', elapsed: '10:00', pastFreeMinutes: 7, capReached: false }, 79)).toMatchObject({ rule: 'trip.wait_charged_each', ruleParams: { max: 40, rate: '79 CUP' }, tone: 'charging' });
    expect(keyOf(known, { kind: 'charging', elapsed: '45:00', pastFreeMinutes: 42, capReached: true }, 79)).toMatchObject({ rule: 'trip.wait_cap_reached', ruleParams: { max: 40 } });
  });

  it('a cap that could not be read: never a number of minutes, never «Máximo alcanzado»', () => {
    const noCap: WaitRules = { ...known, maxBillableMinutes: undefined };
    expect(keyOf(noCap, { kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, 79)).toMatchObject({ rule: 'trip.wait_then_charged_limited', ruleParams: { rate: '79 CUP' } });
    expect(keyOf(noCap, { kind: 'charging', elapsed: '25:00', pastFreeMinutes: 22, capReached: null }, 79)).toMatchObject({ rule: 'trip.wait_charged_limited', ruleParams: { rate: '79 CUP' } });
    expect(keyOf(noCap, { kind: 'charging', elapsed: '25:00', pastFreeMinutes: 22, capReached: null }, null)).toMatchObject({ rule: 'trip.wait_may_charge_limited' });
    expect(keyOf(noCap, { kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, null)).toMatchObject({ rule: 'trip.wait_then_may_charge_limited' });
  });

  it('a rate that could not be read: «se puede cobrar», with the cap when it is known', () => {
    expect(keyOf(known, { kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, null)).toMatchObject({ rule: 'trip.wait_then_may_charge', ruleParams: { max: 40 } });
    expect(keyOf(known, { kind: 'charging', elapsed: '10:00', pastFreeMinutes: 7, capReached: false }, null)).toMatchObject({ rule: 'trip.wait_may_charge', ruleParams: { max: 40 } });
    expect(keyOf(known, { kind: 'charging', elapsed: '45:00', pastFreeMinutes: 42, capReached: true }, null)).toMatchObject({ rule: 'trip.wait_cap_reached_unknown', ruleParams: { max: 40 } });
  });

  it('a 0 rate or a 0 cap: the wait is not charged, whatever else is known', () => {
    expect(keyOf(known, { kind: 'charging', elapsed: '10:00', pastFreeMinutes: 7, capReached: false }, 0)).toMatchObject({ rule: 'trip.wait_not_charged', tone: 'free' });
    expect(keyOf({ ...known, maxBillableMinutes: undefined }, { kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, 0)).toMatchObject({ rule: 'trip.wait_not_charged_after' });
    expect(keyOf({ ...known, maxBillableMinutes: 0 }, { kind: 'charging', elapsed: '10:00', pastFreeMinutes: 7, capReached: true }, null)).toMatchObject({ rule: 'trip.wait_not_charged' });
  });

  it('the status rows', () => {
    expect(waitBoxText({ kind: 'free', elapsed: '01:00', freeLeft: '02:00' }, known, 79).status).toMatchObject({ key: 'trip.wait_free_left', params: { time: '02:00' } });
    expect(waitBoxText({ kind: 'charging', elapsed: '10:00', pastFreeMinutes: 7, capReached: false }, known, 79).status).toMatchObject({ key: 'trip.wait_past_free', params: { count: 7 } });
  });
});

// TG-90 (00740): a scheduled ride reached before its hour waits for the hour, as the server charges it.
describe('waitReadingFrom', () => {
  const HOUR = '2026-12-08T15:20:00.000Z';
  const hour = Date.parse(HOUR);

  it('before the agreed hour: no time waited, and from when it counts', () => {
    expect(waitReadingFrom(AT, HOUR, 5, hour - 60_000, 20)).toEqual({ kind: 'before', startsAt: HOUR });
    expect(waitReadingFrom(AT, HOUR, undefined, hour - 60_000, 20)).toEqual({ kind: 'before', startsAt: HOUR });
  });

  it('from the hour on, it counts from the hour', () => {
    expect(waitReadingFrom(AT, HOUR, 5, hour, 20)).toEqual({ kind: 'free', elapsed: '00:00', freeLeft: '05:00' });
    expect(waitReadingFrom(AT, HOUR, 5, hour + 7 * 60_000, 20)).toMatchObject({ kind: 'charging', pastFreeMinutes: 2 });
  });

  it('a start that is the arrival reads as waitReading, a clock a little behind included', () => {
    expect(waitReadingFrom(AT, AT, 5, at - 30_000, 20)).toEqual(waitReading(AT, 5, at - 30_000, 20));
    expect(waitReadingFrom(null, null, 5, at, 20)).toEqual({ kind: 'pending' });
  });

  it('the box before the hour: 00:00, the hour on Cuba\'s clock and the free minutes', () => {
    const known: WaitRules = { freeMinutes: 3, maxBillableMinutes: 40, serviceRate: 79, bands: [] };
    const box = waitBoxText({ kind: 'before', startsAt: HOUR }, known, 79);
    expect(box).toMatchObject({ time: '00:00', tone: 'free', rule: { key: 'trip.wait_first_free', params: { minutes: 3 } } });
    expect(box.status).toEqual({ key: 'trip.wait_starts_at', params: { time: expect.stringMatching(/11:20/) } });
    expect(waitBoxText({ kind: 'before', startsAt: HOUR }, {}, null).rule).toEqual({ key: 'trip.wait_rules_loading' });
  });
});
