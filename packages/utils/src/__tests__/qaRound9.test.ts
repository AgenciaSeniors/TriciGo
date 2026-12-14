import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as date from '../date';
import { formatArrivalTime, formatTimestamp, getRelativeDay, getRelativeTime } from '../date';

// QA round 9 (2026-11-23), R9-04: a phone whose clock was set by hand on
// 2026-11-01. Android still has Cuba's old rule (UTC−5 from that day), so the
// owner moved the clock an hour forward to read the real time. The clock looks
// right, but the phone's UTC runs 59 min ahead of the server, and every time the
// app works out from Date.now() comes out an hour late: "Llegas ~2:28 a. m."
// with the clock at 1:27.
//
// #1319 let the apps plug the server's clock into these helpers, guessed from the
// Date header of each answer. The guess went wrong after a late answer, a sleep or
// a change of the hour, so on 2026-12-10 that was left out: the helpers read the
// device's own clock, and nothing can plug another one in.

// 05:27 UTC is 1:27 a. m. in Cuba (UTC−4 until 2027-11-07).
const SERVER_MS = Date.parse('2026-11-23T05:27:00Z');
const PHONE_MS = SERVER_MS + 59 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(PHONE_MS);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('R9-04: the times worked out from "now" read the device clock', () => {
  it('the module has no clock source to plug in', () => {
    expect(Object.keys(date)).not.toContain('setClockSource');
    expect(Object.keys(date)).not.toContain('clockNowMs');
  });

  it('formatArrivalTime(1) is the phone time plus a minute: 2:27 on a phone 59 min ahead', () => {
    // 05:27 + 59 min = 06:26 UTC, so a minute from "now" reads 2:27.
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
  });

  it('a phone with automatic time (R6-05) reads the server time: its UTC is the server UTC', () => {
    vi.setSystemTime(SERVER_MS);
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
  });

  it('an explicit "now" still wins', () => {
    expect(formatArrivalTime(10, new Date('2026-11-22T17:05:00Z'))).toMatch(/^1:15\s?p\.\s?m\.$/);
  });

  it('"hace 1 min" for a time a minute before the phone\'s', () => {
    const aMinuteAgo = new Date(PHONE_MS - 60_000).toISOString();
    expect(formatTimestamp(aMinuteAgo, 'relative')).toBe('hace 1 min');
    expect(getRelativeTime(aMinuteAgo)).toBe('hace 1 min');
  });

  it('"Hoy" and "Ayer" follow the phone\'s calendar day in Havana', () => {
    // 03:30 UTC = 23:30 on the 22nd in Cuba; the phone, 59 min ahead, is already at 00:29 on the 23rd.
    const server = Date.parse('2026-11-23T03:30:00Z');
    vi.setSystemTime(server + 59 * 60_000);
    expect(getRelativeDay('2026-11-23T04:20:00Z', 'Hoy', 'Ayer')).toBe('Hoy');
    expect(getRelativeDay('2026-11-23T03:00:00Z', 'Hoy', 'Ayer')).toBe('Ayer');
  });
});
