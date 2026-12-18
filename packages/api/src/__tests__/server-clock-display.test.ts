// ============================================================
// QA R9-04: what the server's clock is used for, and what not
//
// A phone whose clock was set by hand on 2026-11-01 (an hour forward, to undo
// Android's old Cuba rule) reads UTC 59 min ahead of the server, and the arrival
// time worked out from Date.now() comes out an hour late: "Llegas ~2:28 a. m."
// with the clock at 1:27. #1319 had the apps plug serverNowMs() into the date
// helpers of @tricigo/utils (installServerClock). serverNowMs() is the phone's
// clock plus an offset learnt from the Date header of each answer, and after a
// late answer, a sleep or a change of the hour that offset is wrong until the
// next quick answer. On 2026-12-10 the times shown went back to the phone's clock,
// and which scheduled rides are due is asked to the database's own clock.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatArrivalTime, formatTimestamp } from '@tricigo/utils/date';
import { setSupabaseClient } from '../client';
import * as serverClock from '../serverClock';
import { noteServerDate, resetServerClock, serverClockOffsetMs } from '../serverClock';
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
  resetServerClock();
  vi.useRealTimers();
});

describe('the date helpers and the server clock (R9-04)', () => {
  it('nothing installs the server clock in the date helpers', () => {
    expect(Object.keys(serverClock)).not.toContain('installServerClock');
  });

  it('an answer that says the server is 59 min behind changes no time shown', () => {
    noteServerDate(new Date(SERVER_MS).toUTCString(), PHONE_MS);
    expect(serverClockOffsetMs()).not.toBe(0);
    // The phone's clock: 06:26 UTC, so a minute from now reads 2:27.
    expect(formatArrivalTime(1)).toMatch(/^2:27\s?a\.\s?m\.$/);
    expect(formatTimestamp(new Date(PHONE_MS - 60_000).toISOString(), 'relative')).toBe('hace 1 min');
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
    // Before any answer, and after one that said the server time.
    await rideService.getScheduledRides('rider-1');
    noteServerDate(new Date(SERVER_MS).toUTCString(), PHONE_MS);
    await rideService.getScheduledRides('rider-1');
    // The server's flag both times (00739), and no time worked out on the phone in the query.
    expect(asked.filter(([c]) => c === 'scheduled_notified')).toEqual([['scheduled_notified', false], ['scheduled_notified', false]]);
    expect(byTime).toEqual([]);
  });
});
