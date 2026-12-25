// ============================================================
// A ride without a connection: how often the app asks where the driver is.
//
// Measured on Android on 2026-12-25: 438 requests in two and a half minutes,
// some three a second (three quick tries, every second). Each one costs battery
// and data on the network where there is the least of both.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState, Text } from 'react-native';
import { act } from 'react';
import { setOnlineStatus } from '@tricigo/api';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useDriverPositionWithCache } from '../useDriverPosition';

const RPC = '/rest/v1/rpc/get_driver_position_v2';
let backend: FakeSupabase;
let network: 'up' | 'down' | 'hangs' = 'up';
let toFront: () => Promise<void> = async () => {};
const calls = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_driver_position')).length;
const during = async (ms: number) => {
  const before = calls();
  await advance(ms);
  return calls() - before;
};

function answer(): Response | Promise<Response> {
  if (network === 'hangs') return new Promise<Response>(() => {});
  if (network === 'down') throw new TypeError('Network request failed');
  return json([{ latitude: 23.1357, longitude: -82.3666, heading: 90, speed: 5, recorded_at: new Date().toISOString(), age_s: 1 }]);
}

function Probe() {
  const { position, isStale } = useDriverPositionWithCache('ride-1');
  return <Text>{position ? `${position.latitude} ${isStale ? 'stale' : 'live'}` : 'none'}</Text>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  network = 'up';
  setOnlineStatus(true);
  backend = installFakeSupabase({ honorAborts: true });
  backend.onPath('/rest/v1/rides', () => json([{ driver_id: 'drv-1' }]));
  backend.onPath(RPC, answer);
  const listeners = new Set<(state: string) => void>();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, heard: (state: string) => void) => {
    listeners.add(heard);
    return { remove: () => listeners.delete(heard) };
  }) as never);
  toFront = async () => { await act(async () => { listeners.forEach((heard) => heard('active')); }); };
});
afterEach(() => {
  setOnlineStatus(true);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('nobody answers, and the app does not know yet that it is offline', () => {
  it('asks further and further apart: 20 requests at most in two and a half minutes, not 438', async () => {
    network = 'down';
    await renderScreen(Probe);
    const first = await during(10_000);
    expect(await during(140_000)).toBeLessThanOrEqual(12);
    expect(first).toBeLessThanOrEqual(8);
    expect(backend.maxInFlight(RPC)).toBe(1);
  });

  it('one lost request is tried again at once, and the marker does not wait', async () => {
    await renderScreen(Probe);
    await advance(3_000);
    network = 'down';
    await advance(1_100);
    network = 'up';
    expect(await during(1_000)).toBeGreaterThanOrEqual(1);
    expect(await during(10_000)).toBe(10);
  });

  it('is back to one a second within 16 seconds of the server answering, with nothing else to tell it', async () => {
    network = 'down';
    await renderScreen(Probe);
    await advance(120_000);
    network = 'up';
    await advance(16_000);
    expect(screenText()).toBe('23.1357 live');
    expect(await during(10_000)).toBe(10);
  });

  it('the ride whose driver could not be read is not asked about every second either', async () => {
    backend = installFakeSupabase({ honorAborts: true });
    backend.onPath('/rest/v1/rides', () => { throw new TypeError('Network request failed'); });
    await renderScreen(Probe);
    await advance(150_000);
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).length).toBeLessThanOrEqual(20);
  });
});

describe('the app knows it is offline', () => {
  it('asks nothing, and still says in time that the position is old', async () => {
    await renderScreen(Probe);
    await advance(5_000);
    expect(screenText()).toBe('23.1357 live');
    network = 'down';
    setOnlineStatus(false);
    expect(await during(50_000)).toBe(0);
    expect(screenText()).toBe('23.1357 live');
    expect(await during(12_000)).toBe(0);
    expect(screenText()).toBe('23.1357 stale');
    expect(await during(300_000)).toBe(0);
  });

  it('does not try again a request that was hanging when it found out', async () => {
    await renderScreen(Probe);
    await advance(3_000);
    network = 'hangs';
    await advance(2_000);
    setOnlineStatus(false);
    expect(await during(60_000)).toBe(0);
    expect(backend.inFlight(RPC)).toBe(0);
  });

  it('asks within a second of being back, and then once a second', async () => {
    network = 'down';
    await renderScreen(Probe);
    await advance(60_000);
    setOnlineStatus(false);
    await advance(60_000);
    network = 'up';
    setOnlineStatus(true);
    expect(await during(1_000)).toBe(1);
    expect(screenText()).toBe('23.1357 live');
    expect(await during(10_000)).toBe(10);
  });

  it('back online, it drops the request that was left hanging, never two at a time', async () => {
    await renderScreen(Probe);
    await advance(3_000);
    network = 'hangs';
    await advance(2_000);
    setOnlineStatus(false);
    await advance(2_000);
    network = 'up';
    setOnlineStatus(true);
    expect(await during(1_100)).toBeGreaterThanOrEqual(1);
    expect(screenText()).toBe('23.1357 live');
    expect(backend.maxInFlight(RPC)).toBe(1);
  });
});

it('a phone that says every 5 seconds that it is back, with nobody answering, gets one request each time', async () => {
  network = 'down';
  await renderScreen(Probe);
  await advance(30_000);
  const before = calls();
  for (let i = 0; i < 24; i++) {
    setOnlineStatus(false);
    await advance(1_000);
    setOnlineStatus(true);
    await advance(4_000);
  }
  expect(calls() - before).toBeLessThanOrEqual(24);
});

it('on a connection that loses one request in three, the driver is seen as often as before', async () => {
  let sent = 0;
  let seen = 0;
  backend.onPath(RPC, async () => {
    sent += 1;
    if (sent % 3 === 0) {
      await new Promise((done) => { setTimeout(done, 2_000); });
      throw new TypeError('Network request failed');
    }
    seen += 1;
    network = 'up';
    return answer();
  });
  await renderScreen(Probe);
  await advance(120_000);
  // One second for each answer, three for the lost one, and its second try.
  expect(seen).toBeGreaterThanOrEqual(55);
});

describe('the app comes back to the front', () => {
  it('asks at once, whatever it was waiting for', async () => {
    network = 'down';
    await renderScreen(Probe);
    await advance(120_000);
    network = 'up';
    const before = calls();
    await toFront();
    await advance(50);
    expect(calls() - before).toBe(1);
    expect(screenText()).toBe('23.1357 live');
  });

  it('without a connection it asks nothing', async () => {
    await renderScreen(Probe);
    await advance(2_000);
    setOnlineStatus(false);
    await advance(2_000);
    const before = calls();
    await toFront();
    await advance(5_000);
    expect(calls()).toBe(before);
  });
});

it('with a connection it asks once a second, as before', async () => {
  await renderScreen(Probe);
  await advance(1_000);
  expect(await during(60_000)).toBe(60);
  expect(backend.maxInFlight(RPC)).toBe(1);
});
