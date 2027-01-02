// ============================================================
// TG-356: the rider's position polling, when the server refuses or answers slowly.
//
// At arrived_at_destination the server answered 42501 forbidden (fixed in 00794). The hook
// retried each refusal 3 times and started a new question every second while one was still in
// flight: 3-6 requests a second until the ride was paid. Now a refusal backs off, and there is
// never more than one question in flight.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useDriverPositionWithCache } from '../useDriverPosition';

const RIDE_ID = '55555555-5555-4555-8555-555555555555';
let backend: FakeSupabase;
const calls = () => backend.requests.filter((r) => r.path === '/rest/v1/rpc/get_driver_position_v2').length;
const forbidden = () => json({ code: '42501', message: 'forbidden', details: null, hint: null }, { status: 403 });
const position = (latitude = 23.1357) =>
  json([{ latitude, longitude: -82.3597, heading: 0, speed: 0, recorded_at: new Date().toISOString(), age_s: 1 }]);

function Probe() {
  const { position: p } = useDriverPositionWithCache(RIDE_ID);
  return createElement('span', null, p ? `pos ${p.latitude}` : 'waiting');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse('2026-12-19T15:00:00Z'));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // A real fetch settles when the hook aborts it: open requests are counted as the server sees them.
  backend = installFakeSupabase({ honorAborts: true });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ driver_id: 'd1' }]));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a refusal (42501 forbidden)', () => {
  it('is not retried right away, and the polls back off', async () => {
    backend.onPath('/rest/v1/rpc/get_driver_position_v2', forbidden);
    await renderScreen(Probe);
    await advance(1_000);
    expect(calls()).toBe(1); // no retry of the same refusal
    await advance(60_000);
    // Before: 3 requests per second, 180 in this minute. With 2, 4, 8, 16, 30 polls skipped: 5.
    expect(calls()).toBeLessThanOrEqual(6);
    expect(calls()).toBeGreaterThanOrEqual(4);
  });

  it('a success after it goes back to one question a second', async () => {
    let refuse = true;
    backend.onPath('/rest/v1/rpc/get_driver_position_v2', () => (refuse ? forbidden() : position()));
    await renderScreen(Probe);
    await advance(10_000);
    refuse = false;
    await advance(20_000); // the backoff of at most 8 polls ends inside this
    const before = calls();
    await advance(10_000);
    expect(calls() - before).toBe(10);
    expect(screenText()).toBe('pos 23.1357');
  });
});

describe('a slow server (B1: the guard follows the real HTTP request)', () => {
  const RPC = '/rest/v1/rpc/get_driver_position_v2';
  const after = <T,>(ms: number, value: () => T) => new Promise<T>((r) => setTimeout(() => r(value()), ms));

  it('never has two questions in flight', async () => {
    backend.onPath(RPC, () => after(2_500, position));
    await renderScreen(Probe);
    await advance(30_000);
    expect(backend.maxInFlight(RPC)).toBe(1);
    // One question every 3 s (2.5 s of answer, then the next tick), not one a second.
    expect(calls()).toBeLessThanOrEqual(11);
    expect(screenText()).toBe('pos 23.1357');
  });

  it('an answer after 5 s is waited for, with one request open at a time', async () => {
    backend.onPath(RPC, () => after(5_000, position));
    await renderScreen(Probe);
    await advance(7_000);
    expect(screenText()).toBe('pos 23.1357');
    await advance(30_000);
    expect(backend.maxInFlight(RPC)).toBe(1);
    // One question every ~6 s: the answer, then the next tick.
    expect(calls()).toBeLessThanOrEqual(8);
  });

  it('a refusal after 5 s still backs off', async () => {
    backend.onPath(RPC, () => after(5_000, forbidden));
    await renderScreen(Probe);
    await advance(61_000);
    expect(backend.maxInFlight(RPC)).toBe(1);
    // Before: 19 requests in this minute, the refusals arrived after the 3 s timeout and were
    // never seen. With the backoff (2, 4, 8, 16 polls skipped after 5 s answers): about 5.
    expect(calls()).toBeLessThanOrEqual(6);
  });

  it('a connection that hangs is cancelled before the next try, and the app recovers', async () => {
    let hang = true;
    backend.onPath(RPC, () => (hang ? new Promise<Response>(() => {}) : position()));
    await renderScreen(Probe);
    await advance(40_000);
    expect(backend.maxInFlight(RPC)).toBe(1);
    expect(calls()).toBeGreaterThanOrEqual(2); // it gave up on the hung one and asked again
    hang = false;
    await advance(20_000);
    expect(screenText()).toBe('pos 23.1357');
    expect(backend.maxInFlight(RPC)).toBe(1);
  });

  it('leaving the screen cancels the open request', async () => {
    backend.onPath(RPC, () => new Promise<Response>(() => {}));
    const screen = await renderScreen(Probe);
    await advance(1_500);
    expect(backend.inFlight(RPC)).toBe(1);
    await screen.unmount();
    expect(backend.inFlight(RPC)).toBe(0);
    const before = calls();
    await advance(30_000);
    expect(calls()).toBe(before);
  });
});

describe('answers that succeed', () => {
  it('keep the 1-second cadence', async () => {
    backend.onPath('/rest/v1/rpc/get_driver_position_v2', () => position());
    await renderScreen(Probe);
    await advance(10_500);
    expect(calls()).toBe(10);
    expect(screenText()).toBe('pos 23.1357');
  });
});
