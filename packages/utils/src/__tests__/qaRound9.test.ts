import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatArrivalTime, formatTimestamp, getRelativeDay, getRelativeTime, setClockSource } from '../date';

// QA round 9 (2026-11-23), R9-04: a phone whose clock was set by hand on
// 2026-11-01. Android still has Cuba's old rule (UTC−5 from that day), so the
// owner moved the clock an hour forward to read the real time. The clock looks
// right, but the phone's UTC runs 59 min ahead of the server, and every time the
// app worked out from Date.now() came out an hour late: "Llegas ~2:28 a. m."
// with the clock at 1:27.

// 05:27 UTC is 1:27 a. m. in Cuba (UTC−4 until 2027-11-07).
const SERVER_MS = Date.parse('2026-11-23T05:27:00Z');
const PHONE_MS = SERVER_MS + 59 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(PHONE_MS);
});

afterEach(() => {
  setClockSource(null);
  vi.useRealTimers();
});

describe('R9-04: the times the app works out from "now" use the clock source', () => {
  it('formatArrivalTime(1) is the server time plus a minute: 1:28, not 2:28', () => {
    setClockSource(() => SERVER_MS);
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
  });

  it('a phone with automatic time (R6-05) reads the same: its UTC is the server UTC', () => {
    vi.setSystemTime(SERVER_MS);
    // serverNowMs() with no offset is Date.now() itself.
    setClockSource(() => Date.now());
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
  });

  it('an explicit "now" still wins over the clock source', () => {
    setClockSource(() => SERVER_MS);
    expect(formatArrivalTime(10, new Date('2026-11-22T17:05:00Z'))).toMatch(/^1:15\s?p\.\s?m\.$/);
  });

  it('"hace 1 min" for something the server wrote a minute ago, not "hace 1h"', () => {
    setClockSource(() => SERVER_MS);
    const aMinuteAgo = new Date(SERVER_MS - 60_000).toISOString();
    expect(formatTimestamp(aMinuteAgo, 'relative')).toBe('hace 1 min');
    expect(getRelativeTime(aMinuteAgo)).toBe('hace 1 min');
  });

  it('"Hoy" near midnight: 23:00 is today when the server says it is 23:30', () => {
    // 03:30 UTC = 23:30 on the 22nd in Cuba; the phone is already past midnight (00:29 on the 23rd).
    const server = Date.parse('2026-11-23T03:30:00Z');
    vi.setSystemTime(server + 59 * 60_000);
    setClockSource(() => server);
    expect(getRelativeDay('2026-11-23T03:00:00Z', 'Hoy', 'Ayer')).toBe('Hoy');
  });

  it('without a clock source nothing changes: the phone clock, an hour late', () => {
    // 05:27 + 59 min = 06:26 UTC, so a minute from "now" reads 2:27.
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
  });

  it('a clock source that fails or returns nonsense falls back to the phone clock', () => {
    setClockSource(() => Number.NaN);
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
    setClockSource(() => {
      throw new Error('no clock');
    });
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
  });
});
