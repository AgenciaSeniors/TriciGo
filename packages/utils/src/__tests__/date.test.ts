import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  formatDate,
  formatTime,
  formatDuration,
  formatDistance,
  getRelativeTime,
  havanaMidnightUtc,
  havanaDayRangeUtc,
  havanaLocalToUtcIso,
  utcIsoToHavanaLocal,
  cubaTimeZone,
  formatDateTime,
  havanaHourOf,
} from '../date';

// ============================================================
// cubaTimeZone — Cuba kept summer time (UTC-4) from 2026-11-01 to 2027-11-07,
// while tzdata (phones, Node, Postgres) still falls back to UTC-5 that day.
// ============================================================
describe('cubaTimeZone', () => {
  const hour = (iso: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone: cubaTimeZone(iso), hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso));

  it('stays on UTC-4 through the winter of 2026-2027', () => {
    expect(hour('2026-11-01T12:00:00Z')).toBe('08');
    expect(hour('2027-01-15T12:00:00Z')).toBe('08');
    expect(hour('2027-03-13T12:00:00Z')).toBe('08');
  });

  it('is UTC-4 right after the old fall-back instant, and still UTC-4 just before it', () => {
    expect(hour('2026-11-01T04:59:00Z')).toBe('00');
    expect(hour('2026-11-01T05:00:00Z')).toBe('01');
  });

  it('follows tzdata outside the extension', () => {
    expect(cubaTimeZone('2026-01-15T12:00:00Z')).toBe('America/Havana');
    expect(hour('2026-01-15T12:00:00Z')).toBe('07');
    expect(hour('2026-07-15T12:00:00Z')).toBe('08');
    expect(hour('2027-11-08T12:00:00Z')).toBe('07');
  });

  it('falls back to 2027-11-07 01:00 CDT', () => {
    expect(hour('2027-11-07T04:59:00Z')).toBe('00');
    expect(hour('2027-11-07T05:00:00Z')).toBe('00');
  });

  it('accepts a Date, a number and no argument, and an unreadable value means tzdata', () => {
    expect(cubaTimeZone(new Date('2027-01-15T12:00:00Z'))).toBe(cubaTimeZone('2027-01-15T12:00:00Z'));
    expect(cubaTimeZone(Date.parse('2027-01-15T12:00:00Z'))).toBe(cubaTimeZone('2027-01-15T12:00:00Z'));
    expect(typeof cubaTimeZone()).toBe('string');
    expect(cubaTimeZone('not a date')).toBe('America/Havana');
  });

  it('formatDateTime shows Cuban wall time in the extension', () => {
    expect(formatDateTime('2026-12-01T16:00:00Z', { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('12:00');
  });
});

// ============================================================
// formatDuration
// ============================================================
describe('formatDuration', () => {
  it('formats seconds only (< 60s)', () => {
    expect(formatDuration(30)).toBe('30 s');
    expect(formatDuration(1)).toBe('1 s');
    expect(formatDuration(59)).toBe('59 s');
  });

  it('formats minutes only', () => {
    expect(formatDuration(60)).toBe('1 min');
    expect(formatDuration(120)).toBe('2 min');
    expect(formatDuration(300)).toBe('5 min');
  });

  it('formats minutes and seconds', () => {
    expect(formatDuration(90)).toBe('1 min 30 s');
    expect(formatDuration(61)).toBe('1 min 1 s');
  });

  it('formats hours only', () => {
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(7200)).toBe('2 h');
  });

  it('formats hours and minutes', () => {
    expect(formatDuration(3661)).toBe('1 h 1 min');
    expect(formatDuration(5400)).toBe('1 h 30 min');
  });

  it('handles zero', () => {
    expect(formatDuration(0)).toBe('0 s');
  });
});

// ============================================================
// formatDistance
// ============================================================
describe('formatDistance', () => {
  it('formats meters (< 1000m)', () => {
    expect(formatDistance(500)).toBe('500 m');
    expect(formatDistance(1)).toBe('1 m');
    expect(formatDistance(999)).toBe('999 m');
  });

  it('rounds meters to integer', () => {
    expect(formatDistance(500.7)).toBe('501 m');
  });

  it('formats kilometers (>= 1000m)', () => {
    expect(formatDistance(1000)).toBe('1.0 km');
    expect(formatDistance(2500)).toBe('2.5 km');
    expect(formatDistance(10000)).toBe('10.0 km');
  });

  it('shows one decimal for km', () => {
    expect(formatDistance(1234)).toBe('1.2 km');
    expect(formatDistance(1250)).toBe('1.3 km'); // toFixed rounds 1.25 up
  });

  it('handles zero', () => {
    expect(formatDistance(0)).toBe('0 m');
  });
});

// ============================================================
// getRelativeTime
// ============================================================
describe('getRelativeTime', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-12T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Spanish (default)', () => {
    it('returns "ahora" for < 60 seconds ago', () => {
      const iso = new Date('2026-03-12T11:59:30Z').toISOString();
      expect(getRelativeTime(iso)).toBe('ahora');
    });

    it('returns "hace X min" for < 60 minutes ago', () => {
      const iso = new Date('2026-03-12T11:55:00Z').toISOString();
      expect(getRelativeTime(iso)).toBe('hace 5 min');
    });

    it('returns "hace X h" for < 24 hours ago', () => {
      const iso = new Date('2026-03-12T09:00:00Z').toISOString();
      expect(getRelativeTime(iso)).toBe('hace 3 h');
    });

    it('returns "ayer" for 1 day ago', () => {
      const iso = new Date('2026-03-11T12:00:00Z').toISOString();
      expect(getRelativeTime(iso)).toBe('ayer');
    });

    it('returns "hace X días" for > 1 day ago', () => {
      const iso = new Date('2026-03-09T12:00:00Z').toISOString();
      expect(getRelativeTime(iso)).toBe('hace 3 días');
    });
  });

  describe('English', () => {
    it('returns "now" for < 60 seconds ago', () => {
      const iso = new Date('2026-03-12T11:59:30Z').toISOString();
      expect(getRelativeTime(iso, 'en')).toBe('now');
    });

    it('returns "X min ago" for < 60 minutes ago', () => {
      const iso = new Date('2026-03-12T11:55:00Z').toISOString();
      expect(getRelativeTime(iso, 'en')).toBe('5 min ago');
    });

    it('returns "Xh ago" for < 24 hours ago', () => {
      const iso = new Date('2026-03-12T09:00:00Z').toISOString();
      expect(getRelativeTime(iso, 'en')).toBe('3h ago');
    });

    it('returns "yesterday" for 1 day ago', () => {
      const iso = new Date('2026-03-11T12:00:00Z').toISOString();
      expect(getRelativeTime(iso, 'en')).toBe('yesterday');
    });

    it('returns "X days ago" for > 1 day ago', () => {
      const iso = new Date('2026-03-09T12:00:00Z').toISOString();
      expect(getRelativeTime(iso, 'en')).toBe('3 days ago');
    });
  });
});

// ============================================================
// formatDate / formatTime
// These depend on Intl + timezone, so we test basic behavior
// ============================================================
describe('formatDate', () => {
  it('returns a string containing the year', () => {
    const result = formatDate('2026-03-12T10:30:00Z');
    expect(result).toContain('2026');
  });

  it('returns a non-empty string', () => {
    expect(formatDate('2026-01-15T00:00:00Z').length).toBeGreaterThan(0);
  });
});

describe('formatTime', () => {
  it('returns a string with time format (contains ":")', () => {
    const result = formatTime('2026-03-12T10:30:00Z');
    expect(result).toContain(':');
  });

  it('returns a non-empty string', () => {
    expect(formatTime('2026-03-12T23:59:00Z').length).toBeGreaterThan(0);
  });
});

// ============================================================
// havanaMidnightUtc — anchors to Havana calendar day (handles DST)
// ============================================================
describe('havanaMidnightUtc', () => {
  // The driver's chat asks for the day of every message. Each one built 29 clocks, and with 150 messages an
  // Android emulator took 29 s to open it (2027-01-01).
  it('asked for each row of a list, builds no more clocks than zones', () => {
    const real = Intl.DateTimeFormat;
    let built = 0;
    Intl.DateTimeFormat = new Proxy(real, { construct(clock, options) { built += 1; return Reflect.construct(clock, options); } });
    try {
      const days = Array.from({ length: 150 }, (_, i) => havanaMidnightUtc(new Date(Date.UTC(2027, 0, 1, 12, i))).toISOString());
      expect([...new Set(days)]).toEqual(['2027-01-01T04:00:00.000Z']);
      expect(built).toBeLessThanOrEqual(2);
    } finally { Intl.DateTimeFormat = real; }
  });

  it('gives a date of its own each time', () => {
    const noon = new Date('2027-01-01T16:00:00Z');
    havanaMidnightUtc(noon).setUTCFullYear(1999);
    expect(havanaMidnightUtc(noon).toISOString()).toBe('2027-01-01T04:00:00.000Z');
  });

  it('returns 05:00 UTC during CST (Jan, UTC-5)', () => {
    // Daytime UTC, well within Havana's same calendar day.
    const result = havanaMidnightUtc(new Date('2026-01-15T15:30:00Z'));
    expect(result.toISOString()).toBe('2026-01-15T05:00:00.000Z');
  });

  it('returns 04:00 UTC during CDT (Jul, UTC-4)', () => {
    const result = havanaMidnightUtc(new Date('2026-07-15T15:30:00Z'));
    expect(result.toISOString()).toBe('2026-07-15T04:00:00.000Z');
  });

  it('walks back to the previous Havana day when UTC has rolled over', () => {
    // 2026-01-15T03:00:00Z = 2026-01-14T22:00:00 in Havana (CST).
    // Today in Havana is still the 14th, so midnight = 2026-01-14T05:00:00Z.
    const result = havanaMidnightUtc(new Date('2026-01-15T03:00:00Z'));
    expect(result.toISOString()).toBe('2026-01-14T05:00:00.000Z');
  });

  it('starts the skipped-midnight date at its first real instant', () => {
    expect(havanaMidnightUtc(new Date('2026-03-08T15:00:00Z')).toISOString())
      .toBe('2026-03-08T05:00:00.000Z');
  });

  it('defaults `now` to current time when called without args', () => {
    const result = havanaMidnightUtc();
    // Just sanity-check the shape: a Date whose UTC time is 04:00 or 05:00.
    expect(result).toBeInstanceOf(Date);
    expect([4, 5]).toContain(result.getUTCHours());
    expect(result.getUTCMinutes()).toBe(0);
    expect(result.getUTCSeconds()).toBe(0);
  });
});

// ============================================================
// havanaDayRangeUtc — [start, end) UTC instants of a Havana calendar day
// ============================================================
describe('havanaDayRangeUtc', () => {
  it('returns 05:00Z boundaries during CST (Jan, UTC-5)', () => {
    const { start, end } = havanaDayRangeUtc('2026-01-15');
    expect(start.toISOString()).toBe('2026-01-15T05:00:00.000Z');
    expect(end.toISOString()).toBe('2026-01-16T05:00:00.000Z');
  });

  it('returns 04:00Z boundaries during CDT (Jul, UTC-4)', () => {
    const { start, end } = havanaDayRangeUtc('2026-07-15');
    expect(start.toISOString()).toBe('2026-07-15T04:00:00.000Z');
    expect(end.toISOString()).toBe('2026-07-16T04:00:00.000Z');
  });

  it('rolls over month and year boundaries', () => {
    // Winter 2026-2027 stays on UTC-4 (Cuba kept summer time).
    const { start, end } = havanaDayRangeUtc('2026-12-31');
    expect(start.toISOString()).toBe('2026-12-31T04:00:00.000Z');
    expect(end.toISOString()).toBe('2027-01-01T04:00:00.000Z');
  });

  it('2026-11-01 is a normal UTC-4 day: Cuba did not fall back', () => {
    const { start, end } = havanaDayRangeUtc('2026-11-01');
    expect(start.toISOString()).toBe('2026-11-01T04:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-02T04:00:00.000Z');
  });

  it('includes the first occurrence of the repeated midnight', () => {
    const { start, end } = havanaDayRangeUtc('2027-11-07');
    expect(start.toISOString()).toBe('2027-11-07T04:00:00.000Z');
    expect(havanaDayRangeUtc('2027-11-06').end).toEqual(start);
    expect(end.toISOString()).toBe('2027-11-08T05:00:00.000Z');
    expect(Date.parse('2027-11-07T04:30:00Z')).toBeGreaterThanOrEqual(start.getTime());
    expect(end.getTime() - start.getTime()).toBe(25 * 3600_000);
  });

  it('excludes the previous date during the skipped midnight', () => {
    const { start, end } = havanaDayRangeUtc('2026-03-08');
    expect(start.toISOString()).toBe('2026-03-08T05:00:00.000Z');
    expect(havanaDayRangeUtc('2026-03-07').end).toEqual(start);
    expect(end.toISOString()).toBe('2026-03-09T04:00:00.000Z');
    expect(Date.parse('2026-03-08T04:00:00Z')).toBeLessThan(start.getTime());
    expect(end.getTime() - start.getTime()).toBe(23 * 3600_000);
  });

  it.each([
    ['2026-03-07', '2026-03-08', '2026-03-07'],
    ['2027-11-06', '2027-11-07', '2027-11-07'],
  ])('assigns 04:30Z across %s and %s to %s only', (previous, day, expected) => {
    const row = new Date(`${day}T04:30:00Z`);
    const matches = [previous, day].filter((date) => {
      const { start, end } = havanaDayRangeUtc(date);
      return start <= row && row < end;
    });
    expect(matches).toEqual([expected]);
  });

  it('throws on malformed input', () => {
    expect(() => havanaDayRangeUtc('15/01/2026')).toThrow();
    expect(() => havanaDayRangeUtc('')).toThrow();
  });
});

describe('havanaLocalToUtcIso', () => {
  it('reads a datetime-local value as Havana time in winter (UTC-5)', () => {
    expect(havanaLocalToUtcIso('2026-01-15T10:00')).toBe('2026-01-15T15:00:00.000Z');
  });

  it('reads it as Havana time in summer (UTC-4)', () => {
    expect(havanaLocalToUtcIso('2026-07-15T10:00')).toBe('2026-07-15T14:00:00.000Z');
  });

  it('crosses into the next UTC day', () => {
    expect(havanaLocalToUtcIso('2026-01-15T22:30')).toBe('2026-01-16T03:30:00.000Z');
  });

  it('keeps UTC-4 across 2026-11-01: Cuba kept summer time until 2027-11-07', () => {
    expect(havanaLocalToUtcIso('2026-10-31T10:00')).toBe('2026-10-31T14:00:00.000Z');
    expect(havanaLocalToUtcIso('2026-11-02T10:00')).toBe('2026-11-02T14:00:00.000Z');
    expect(havanaLocalToUtcIso('2027-01-15T10:00')).toBe('2027-01-15T14:00:00.000Z');
  });

  it('uses the offset in force on each side of the November 2027 change', () => {
    expect(havanaLocalToUtcIso('2027-11-06T10:00')).toBe('2027-11-06T14:00:00.000Z');
    expect(havanaLocalToUtcIso('2027-11-08T10:00')).toBe('2027-11-08T15:00:00.000Z');
  });

  it('uses the offset in force right after each change, even when the first guess is on the other side', () => {
    // March: 00:00 CST jumps to 01:00 CDT. November: 01:00 CDT falls back to 00:00 CST.
    expect(havanaLocalToUtcIso('2026-03-08T02:00')).toBe('2026-03-08T06:00:00.000Z');
    expect(havanaLocalToUtcIso('2027-11-07T02:00')).toBe('2027-11-07T07:00:00.000Z');
    expect(havanaLocalToUtcIso('2027-11-07T01:30')).toBe('2027-11-07T06:30:00.000Z');
  });

  it('moves a time inside the spring gap (Havana 00:00–00:59 on the March change day) forward an hour', () => {
    expect(havanaLocalToUtcIso('2026-03-08T00:30')).toBe('2026-03-08T05:30:00.000Z');
  });

  it('rejects anything that is not YYYY-MM-DDTHH:mm', () => {
    expect(() => havanaLocalToUtcIso('2026-01-15')).toThrow('YYYY-MM-DDTHH:mm');
    expect(() => havanaLocalToUtcIso('')).toThrow('YYYY-MM-DDTHH:mm');
  });

  it('reads a time in the repeated November hour as the first one, still on summer time', () => {
    // 01:00 CDT falls back to 00:00 CST: 00:30 happens at 04:30Z and again at 05:30Z.
    expect(havanaLocalToUtcIso('2027-11-07T00:30')).toBe('2027-11-07T04:30:00.000Z');
  });

  it('rejects a date or time that does not exist instead of rolling it over', () => {
    expect(() => havanaLocalToUtcIso('2026-02-30T10:00')).toThrow('not a real date and time');
    expect(() => havanaLocalToUtcIso('2026-13-01T10:00')).toThrow('not a real date and time');
    expect(() => havanaLocalToUtcIso('2026-00-10T10:00')).toThrow('not a real date and time');
    expect(() => havanaLocalToUtcIso('2026-01-15T24:00')).toThrow('not a real date and time');
    expect(() => havanaLocalToUtcIso('2026-01-15T10:60')).toThrow('not a real date and time');
    expect(() => havanaLocalToUtcIso('2026-04-31T10:00')).toThrow('not a real date and time');
  });

  it('accepts the last valid values', () => {
    expect(havanaLocalToUtcIso('2028-02-29T23:59')).toBe('2028-03-01T04:59:00.000Z');
  });
});

describe('utcIsoToHavanaLocal', () => {
  it('gives the Havana wall clock as a datetime-local value', () => {
    expect(utcIsoToHavanaLocal('2026-01-15T15:00:00.000Z')).toBe('2026-01-15T10:00');
    expect(utcIsoToHavanaLocal('2026-07-15T14:00:00.000Z')).toBe('2026-07-15T10:00');
    expect(utcIsoToHavanaLocal('2026-01-16T03:30:00.000Z')).toBe('2026-01-15T22:30');
  });

  it('round-trips with havanaLocalToUtcIso', () => {
    for (const v of ['2026-03-20T08:15', '2026-12-24T23:59', '2026-06-01T00:00']) {
      expect(utcIsoToHavanaLocal(havanaLocalToUtcIso(v))).toBe(v);
    }
  });
});

// ============================================================
// havanaHourOf — TG-97: "Actividad por hora" bucketed trips by the phone's clock.
// ============================================================
describe('havanaHourOf', () => {
  it('reads Cuba\'s clock, summer time kept (UTC-4) on 2026-12-06', () => {
    // QA Triciclo's trips: 14:xx, 16:xx, 17:xx and 19:xx in Cuba.
    expect(havanaHourOf('2026-12-06T18:20:00Z')).toBe(14);
    expect(havanaHourOf('2026-12-06T20:05:00Z')).toBe(16);
    expect(havanaHourOf('2026-12-06T21:40:00Z')).toBe(17);
    expect(havanaHourOf('2026-12-06T23:59:00Z')).toBe(19);
  });

  it('does not depend on the phone\'s time zone', () => {
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'America/Sao_Paulo';
      expect(havanaHourOf(new Date('2026-12-06T18:20:00Z'))).toBe(14);
      process.env.TZ = 'Asia/Tokyo';
      expect(havanaHourOf(Date.parse('2026-12-06T18:20:00Z'))).toBe(14);
    } finally {
      process.env.TZ = tz;
    }
  });

  it('uses UTC-5 in winter outside the extension, and midnight is 0', () => {
    expect(havanaHourOf('2028-01-15T05:30:00Z')).toBe(0);
    expect(havanaHourOf('2026-07-15T04:00:00Z')).toBe(0);
  });

  it('is null for an unreadable instant', () => {
    expect(havanaHourOf('not a date')).toBeNull();
  });
});
