// TG-96 point 13: the wait box says the free time left and counts on the clock it is given.
import { describe, expect, it } from 'vitest';
import { DEFAULT_WAIT_RULES, waitReading, waitRulesFrom } from '../waitReading';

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

  it('starts at 0 on a clock behind the server', () => {
    expect(waitReading(AT, 5, at - 30_000)).toEqual({ kind: 'free', elapsed: '00:00', freeLeft: '05:00' });
  });
});

describe('waitRulesFrom', () => {
  it('takes the service\'s free minutes and the platform\'s cap', () => {
    expect(waitRulesFrom(3, '10')).toEqual({ freeMinutes: 3, maxBillableMinutes: 10 });
    // platform_config.value is jsonb: a number, or a string with or without quotes.
    expect(waitRulesFrom(3, 10)).toEqual({ freeMinutes: 3, maxBillableMinutes: 10 });
    expect(waitRulesFrom(3, '"10"')).toEqual({ freeMinutes: 3, maxBillableMinutes: 10 });
  });

  it('rounds the cap and keeps it at 0 or more, as the server casts it', () => {
    expect(waitRulesFrom(5, '12.6')).toEqual({ freeMinutes: 5, maxBillableMinutes: 13 });
    expect(waitRulesFrom(5, '-4')).toEqual({ freeMinutes: 5, maxBillableMinutes: 0 });
  });

  it('falls back to the server\'s defaults (5 free, 20 charged) for what it cannot read', () => {
    expect(DEFAULT_WAIT_RULES).toEqual({ freeMinutes: 5, maxBillableMinutes: 20 });
    expect(waitRulesFrom(null, null)).toEqual(DEFAULT_WAIT_RULES);
    expect(waitRulesFrom(undefined, 'abc')).toEqual(DEFAULT_WAIT_RULES);
    expect(waitRulesFrom(Number.NaN, '')).toEqual(DEFAULT_WAIT_RULES);
  });
});
