// ============================================================
// QA R9-04: the passenger app shows times on the server's clock
//
// A phone whose clock was set by hand on 2026-11-01 (an hour forward, to undo
// Android's old Cuba rule) reads UTC 59 min ahead of the server. The arrival
// time was worked out from Date.now() and came out an hour late: "Llegas
// ~2:28 a. m." with the clock at 1:27. installServerClock() makes the date
// helpers of @tricigo/utils read serverNowMs(), which learns the offset from
// the Date header of every Supabase response.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatArrivalTime, formatTimestamp, setClockSource } from '@tricigo/utils/date';
import { setSupabaseClient } from '../client';
import { installServerClock, noteServerDate, resetServerClock } from '../serverClock';
import { rideService } from '../services/ride.service';

// 05:27 UTC is 1:27 a. m. in Cuba (UTC−4 until 2027-11-07).
const SERVER_MS = Date.parse('2026-11-23T05:27:00Z');
const PHONE_MS = SERVER_MS + 59 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(PHONE_MS);
  resetServerClock();
});

afterEach(() => {
  setClockSource(null);
  resetServerClock();
  vi.useRealTimers();
});

describe('installServerClock (R9-04)', () => {
  it('a phone 59 min ahead of the server shows the server time plus a minute: 1:28, not 2:28', () => {
    installServerClock();
    // A Supabase response arrives: its Date header carries the server's clock.
    noteServerDate(new Date(SERVER_MS).toUTCString(), PHONE_MS);
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
    expect(formatTimestamp(new Date(SERVER_MS - 60_000).toISOString(), 'relative')).toBe('hace 1 min');
  });

  it('a phone with automatic time (R6-05) is unchanged: no offset, its own UTC', () => {
    vi.setSystemTime(SERVER_MS);
    installServerClock();
    noteServerDate(new Date(SERVER_MS).toUTCString(), SERVER_MS);
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
  });

  it('before any response there is no offset yet: the phone clock', () => {
    installServerClock();
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
  });
});

describe('getScheduledRides (R9-04)', () => {
  it('asks whether the search opened, not what time it is: a phone an hour ahead keeps the next hour', async () => {
    const asked: Array<[string, unknown]> = [];
    const byTime: string[] = [];
    const query: Record<string, unknown> = {
      select: () => query,
      eq: (column: string, value: unknown) => { asked.push([column, value]); return query; },
      order: () => Promise.resolve({ data: [], error: null }),
    };
    for (const op of ['gt', 'gte', 'lt', 'lte']) query[op] = (column: string) => { byTime.push(column); return query; };
    setSupabaseClient({
      from: () => query,
      auth: { onAuthStateChange: () => undefined, getSession: async () => ({ data: { session: null }, error: null }) },
    } as never);
    noteServerDate(new Date(SERVER_MS).toUTCString(), PHONE_MS);
    await rideService.getScheduledRides('rider-1');
    expect(asked).toContainEqual(['scheduled_notified', false]);
    expect(byTime).toEqual([]);
  });
});
