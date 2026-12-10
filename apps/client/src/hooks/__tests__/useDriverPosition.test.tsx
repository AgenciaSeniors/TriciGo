// ============================================================
// "Posición desactualizada", with phones whose clocks run ahead (R9-04).
//
// Since 2026-11-01 many phones in Cuba are set an hour ahead by hand. The date of a ride's
// point is the driver's phone's, so comparing it with the server's clock made a driver who
// stopped sending look live for an hour.
//
// The real hook, against a server that answers like production: the last point whose own date
// is less than a minute old, else the last heartbeat. Every second of every case, "live" has to
// be true. The rules are tested with random rides in services/__tests__/positionAge.test.ts.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { useDriverPositionWithCache } from '../useDriverPosition';

const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const START = Date.parse('2026-12-10T15:00:00Z');
const HOUR = 60 * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const down = () => json({ message: 'down' }, { status: 503 });

let backend: FakeSupabase;
let riderAhead = 0;
let driverAhead = 0;
let online = true;
let points: { recorded: number; received: number }[] = [];
let heartbeat = 0;
/** What the server answers to the n-th question about received_at (from 1). */
let receipts: (n: number) => 'ok' | 'down' | 'silent' = () => 'ok';
let asked = 0;

const serverNow = () => Date.now() - riderAhead;
const trueAgeMs = () => serverNow() - Math.max(heartbeat, ...points.map((p) => p.received));

/** The driver's app sent a point `agoMs` ago (the server takes it as a heartbeat too). */
function sendPoint(agoMs = 0) {
  const received = serverNow() - agoMs;
  points.push({ recorded: received + driverAhead, received });
  heartbeat = received + 1;
}

function Probe() {
  const { position, isStale } = useDriverPositionWithCache(RIDE_ID);
  return createElement('span', null, position ? (isStale ? 'stale' : 'live') : 'waiting');
}

function setClocks(clocks: { rider: number; driver: number }) {
  riderAhead = clocks.rider;
  driverAhead = clocks.driver;
  vi.setSystemTime(START + riderAhead);
  noteServerDate(new Date(serverNow()).toUTCString(), Date.now());
}

/** Lets the seconds pass one by one. Whenever the rider sees "live", it has to be true. */
async function watch(seconds: number, eachSecond: (second: number) => void = () => {}) {
  const seen: string[] = [];
  for (let s = 1; s <= seconds; s++) {
    eachSecond(s);
    await advance(1_000);
    seen.push(screenText());
    if (screenText() === 'live') expect(trueAgeMs(), `second ${s}`).toBeLessThanOrEqual(61_000);
  }
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  points = [];
  heartbeat = 0;
  online = true;
  receipts = () => 'ok';
  asked = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ driver_id: 'd1' }]));
  backend.onPath('/rest/v1/rpc/get_driver_position', () => {
    if (!online) return down();
    const last = points.filter((p) => p.recorded > serverNow() - 60_000).sort((a, b) => b.recorded - a.recorded)[0];
    return json([{ latitude: 23.1357, longitude: -82.3597, heading: 0, speed: 0, recorded_at: iso(last ? last.recorded : heartbeat) }]);
  });
  backend.onPath('/rest/v1/ride_location_events', (req) => {
    asked += 1;
    const answer = online ? receipts(asked) : 'down';
    if (answer === 'down') return down();
    if (answer === 'silent') return new Promise<Response>(() => {});
    const query = new URL(req.path, 'http://x').searchParams;
    expect(query.get('ride_id')).toBe(`eq.${RIDE_ID}`);
    const upTo = Date.parse(query.get('recorded_at')!.replace('lte.', ''));
    const point = points.filter((p) => p.recorded <= upTo).sort((a, b) => b.recorded - a.recorded)[0];
    return json(point ? [{ recorded_at: iso(point.recorded), received_at: iso(point.received) }] : []);
  });
});

afterEach(() => {
  resetServerClock();
  vi.useRealTimers();
});

const CLOCKS = {
  'both phones on time': { rider: 0, driver: 0 },
  'the rider an hour ahead': { rider: HOUR, driver: 0 },
  'the driver an hour ahead': { rider: 0, driver: HOUR },
  'both an hour ahead': { rider: HOUR, driver: HOUR },
};
const RECEIPTS: Record<string, typeof receipts> = {
  answers: () => 'ok',
  'fails once': (n) => (n === 1 ? 'down' : 'ok'),
  'fails five times in a row': (n) => (n <= 5 ? 'down' : 'ok'),
  'always fails': () => 'down',
  'never answers': () => 'silent',
};
const CASES = Object.entries(CLOCKS).flatMap(([clock, skew]) =>
  Object.entries(RECEIPTS).map(([receipt, answer]) => ({ clock, receipt, skew, answer })),
);

describe.each(CASES)('$clock, received_at $receipt', ({ skew, answer, receipt }) => {
  beforeEach(() => {
    setClocks(skew);
    receipts = answer;
  });

  it('opening a ride on a position from two minutes ago never shows it as live', async () => {
    sendPoint(120_000);
    await renderScreen(Probe);
    const seen = await watch(90);
    expect(seen).not.toContain('live');
    expect(seen.slice(5).every((s) => s === 'stale')).toBe(true);
  });

  it('a driver who is sending shows as live within ten seconds, and stays so', async () => {
    sendPoint();
    await renderScreen(Probe);
    const seen = await watch(90, (s) => s % 3 === 0 && sendPoint());
    expect(seen.slice(10).every((s) => s === 'live')).toBe(true);
    if (receipt === 'answers') {
      // The position waits for its age: no warning that goes away a moment later.
      expect(seen).not.toContain('stale');
      // The changes do the rest: one question, not one per second.
      expect(asked).toBe(1);
    }
  });

  it('a driver who stops sending turns stale after a minute and does not come back', async () => {
    sendPoint();
    await renderScreen(Probe);
    await watch(30, (s) => s % 3 === 0 && sendPoint());
    const seen = await watch(150);
    expect(seen[30]).toBe('live');
    expect(seen.slice(62).every((s) => s === 'stale')).toBe(true);
  });
});

describe.each(Object.entries(CLOCKS))('a stopped driver, %s', (_name, skew) => {
  beforeEach(() => setClocks(skew));

  // 99 of 100 points arrive within 25 s of the one before (production, 30 days to 2026-12-10).
  it.each([10, 25, 50])('is live while a point from the same place arrives every %s s', async (every) => {
    sendPoint();
    await renderScreen(Probe);
    const seen = await watch(300, (s) => s % every === 0 && sendPoint());
    expect(seen.slice(3).every((s) => s === 'live')).toBe(true);
  });
});

it('a stopped driver on time whose phone only sends heartbeats is live', async () => {
  setClocks({ rider: HOUR, driver: 0 });
  sendPoint();
  await renderScreen(Probe);
  const seen = await watch(300, (s) => {
    if (s % 50 === 0) heartbeat = serverNow();
  });
  expect(seen.slice(3).every((s) => s === 'live')).toBe(true);
});

it('asks about the same position again after a failure', async () => {
  setClocks({ rider: HOUR, driver: HOUR });
  receipts = RECEIPTS['fails once']!;
  sendPoint(120_000);
  await renderScreen(Probe);
  await watch(15);
  expect(screenText()).toBe('stale');
  expect(asked).toBe(2);
});

it('turns stale when the rider loses the connection', async () => {
  setClocks({ rider: 0, driver: HOUR });
  sendPoint();
  await renderScreen(Probe);
  await watch(10, (s) => s % 3 === 0 && sendPoint());
  expect(screenText()).toBe('live');
  online = false;
  await watch(70);
  expect(screenText()).toBe('stale');
});

it('after a gap, a position new to the rider but three minutes old is stale until the driver sends again', async () => {
  setClocks({ rider: HOUR, driver: HOUR });
  sendPoint();
  await renderScreen(Probe);
  await watch(3);
  online = false;
  await watch(120);
  sendPoint(); // the last one before the driver's phone died
  await watch(180);
  online = true;
  const back = await watch(30);
  expect(back).not.toContain('live');
  sendPoint();
  await watch(20);
  expect(screenText()).toBe('live');
});

it('reopening the app without connection does not make an old position recent', async () => {
  setClocks({ rider: 0, driver: HOUR });
  sendPoint();
  const first = await renderScreen(Probe);
  await watch(600); // open all along: the phone asked a second ago, the driver stopped 10 min ago
  expect(screenText()).toBe('stale');
  const saved = await (await import('@react-native-async-storage/async-storage')).default.getItem('@tricigo/driver-position-cache');
  await first.unmount();
  // The app was killed: nothing cleared the saved position.
  await (await import('@react-native-async-storage/async-storage')).default.setItem('@tricigo/driver-position-cache', saved!);
  online = false;
  await renderScreen(Probe);
  expect(await watch(10)).not.toContain('live');
  expect(screenText()).toBe('stale');
});

it('an answer that arrives late does not count as news from the driver', async () => {
  setClocks({ rider: 0, driver: HOUR });
  receipts = RECEIPTS['always fails']!;
  const answer = (at: string) => json([{ latitude: 23.1, longitude: -82.3, heading: 0, speed: 0, recorded_at: at }]);
  sendPoint(120_000);
  heartbeat = serverNow() - 120_000;
  let n = 0;
  backend.onPath('/rest/v1/rpc/get_driver_position', async () => {
    n += 1;
    // The second and the fourth answers take 2.5 s, and bring the position from before.
    if (n === 2 || n === 4) {
      await new Promise((r) => setTimeout(r, 2_500));
      return answer(iso(START - 200_000));
    }
    return answer(iso(START - 120_000));
  });
  await renderScreen(Probe);
  expect(await watch(30)).not.toContain('live');
});
