import { describe, expect, it } from 'vitest';
import { havanaLocalToUtcIso } from '@tricigo/utils/date';
import { formatAdminDay, formatPeriod } from '../formatDate';

/** An instant typed on Cuba's clock, as the forms send it. */
const cuba = (value: string) => havanaLocalToUtcIso(value);
const text = (from: string | null, until: string | null) => {
  const p = formatPeriod(from, until);
  return p.end === null ? p.start : `${p.start} → ${p.end}`;
};

describe('formatAdminDay', () => {
  it('is the day in Cuba, not in UTC', () => {
    expect(formatAdminDay('2026-12-08T03:59:00Z')).toBe('7 dic 2026');
    expect(formatAdminDay('2026-12-08T04:00:00Z')).toBe('8 dic 2026');
    expect(formatAdminDay('nope')).toBe('\u2014');
  });
});

describe('formatPeriod', () => {
  it('writes both years when they differ, and once when they do not', () => {
    expect(text(cuba('2026-12-01T00:00'), cuba('2027-01-31T23:59'))).toBe('1 dic 2026 → 31 ene 2027');
    expect(text(cuba('2026-12-20T00:00'), cuba('2026-12-31T23:59'))).toBe('20 dic → 31 dic 2026');
  });

  it('leaves the hour out when the period starts and ends with the day in Cuba, not in UTC', () => {
    expect(text('2026-12-01T04:00:00Z', '2027-02-01T03:59:59.999Z')).toBe('1 dic 2026 → 31 ene 2027');
    // Midnight in UTC is 20:00 of the day before in Cuba.
    expect(text('2026-12-01T00:00:00Z', '2027-02-01T00:00:00Z')).toBe('30 nov 2026, 20:00 → 31 ene 2027, 20:00');
  });

  it('an end at 00:00 closes the day before: the end is not included', () => {
    expect(text(cuba('2026-12-01T00:00'), cuba('2027-02-01T00:00'))).toBe('1 dic 2026 → 31 ene 2027');
    expect(formatPeriod(cuba('2026-12-01T00:00'), cuba('2027-02-01T00:00')).title).toBe('01 dic 2026, 00:00 → 01 feb 2027, 00:00');
  });

  it('keeps the hour of an edge that cuts a day, on that edge only', () => {
    expect(text(cuba('2026-12-01T18:30'), cuba('2027-01-31T23:59'))).toBe('1 dic 2026, 18:30 → 31 ene 2027');
    expect(text(cuba('2026-12-01T00:00'), cuba('2027-01-01T00:59'))).toBe('1 dic 2026 → 1 ene 2027, 00:59');
    // 23:59 ends a day but does not start one, and 00:01 is not midnight.
    expect(text(cuba('2026-12-01T23:59'), cuba('2026-12-31T00:01'))).toBe('1 dic, 23:59 → 31 dic 2026, 00:01');
  });

  it('one whole day is one date', () => {
    expect(text(cuba('2026-12-31T00:00'), cuba('2026-12-31T23:59'))).toBe('31 dic 2026');
    expect(text(cuba('2026-12-31T00:00'), cuba('2027-01-01T00:00'))).toBe('31 dic 2026');
    expect(text(cuba('2026-12-31T10:00'), cuba('2026-12-31T18:00'))).toBe('31 dic, 10:00 → 31 dic 2026, 18:00');
  });

  it('the title has the hour of both ends', () => {
    expect(formatPeriod(cuba('2026-12-01T00:00'), cuba('2027-01-31T23:59')).title).toBe('01 dic 2026, 00:00 → 31 ene 2027, 23:59');
  });

  it('a plain day is that day, whatever the time zone', () => {
    expect(text('2026-12-20', '2026-12-31')).toBe('20 dic → 31 dic 2026');
    expect(text('2026-12-28', '2027-01-03')).toBe('28 dic 2026 → 3 ene 2027');
    expect(text('2026-12-20', '2026-12-20')).toBe('20 dic 2026');
    expect(formatPeriod('2026-12-20', '2026-12-31').title).toBe('20 dic 2026 → 31 dic 2026');
  });

  it('open and unreadable ends', () => {
    expect(text(cuba('2026-12-01T00:00'), null)).toBe('1 dic 2026 → ∞');
    expect(text(null, cuba('2027-01-31T23:59'))).toBe('— → 31 ene 2027');
    expect(text(null, null)).toBe('— → ∞');
    expect(text('nope', 'nope')).toBe('— → ∞');
  });

  describe('the days Cuba changes the clock', () => {
    it('spring: the day starts at 01:00, and that is its start', () => {
      // 12 March 2028: 00:00 does not exist.
      expect(text('2028-03-12T05:00:00Z', '2028-03-13T03:59:00Z')).toBe('12 mar 2028');
      expect(text(cuba('2028-03-12T00:00'), cuba('2028-03-20T23:59'))).toBe('12 mar → 20 mar 2028');
      // 00:00 of the 13th, one hour earlier in UTC than the day before.
      expect(text('2028-03-11T05:00:00Z', '2028-03-13T04:00:00Z')).toBe('11 mar → 12 mar 2028');
    });

    it('autumn: 00:00 comes twice and only the first one starts the day, which has 25 hours', () => {
      // 5 November 2028: 04:00Z is the first midnight and 05:00Z the second one.
      expect(text('2028-11-05T04:00:00Z', '2028-11-06T04:59:00Z')).toBe('5 nov 2028');
      expect(text('2028-11-05T05:00:00Z', '2028-11-06T04:59:00Z')).toBe('5 nov, 00:00 → 5 nov 2028');
    });

    it('1 November 2026 had no change: Cuba kept summer time', () => {
      expect(text('2026-11-01T04:00:00Z', '2026-11-02T03:59:00Z')).toBe('1 nov 2026');
    });
  });
});
