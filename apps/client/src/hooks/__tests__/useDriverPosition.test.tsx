// ============================================================
// "Posición desactualizada", with phones whose clocks are wrong (R9-04).
//
// Since 2026-11-01 many phones in Cuba are set an hour ahead by hand. The date of a ride's point
// is the driver's phone's, so comparing dates made a driver who stopped sending look live for an
// hour. Since 00741 the server says how old the position is (get_driver_position_v2), and the
// app only adds the time since it asked.
//
// The real hook, against a server that answers like 00741. Every second of every case, "live"
// has to be true. The SQL is rehearsed in supabase/tests/00741.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useDriverPositionWithCache } from '../useDriverPosition';

const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const START = Date.parse('2026-12-10T15:00:00Z');
const HOUR = 60 * 60_000;
const CACHE_KEY = '@tricigo/driver-position-cache';
const iso = (ms: number) => new Date(ms).toISOString();

let backend: FakeSupabase;
let riderAhead = 0;
let driverAhead = 0;
let online = true;
let points: { recorded: number; received: number }[] = [];
let heartbeat = 0;

const serverNow = () => Date.now() - riderAhead;
const trueAgeMs = () => serverNow() - Math.max(heartbeat, ...points.map((p) => p.received));
const calls = (fn: string) => backend.requests.filter((r) => r.path === `/rest/v1/rpc/${fn}`).length;

/** The driver's app sent a point `agoMs` ago (the server takes it as a heartbeat too). */
function sendPoint(agoMs = 0) {
  const received = serverNow() - agoMs;
  points.push({ recorded: received + driverAhead, received });
  heartbeat = received;
}

const row = (recorded: number, latitude = 23.1357) => ({ latitude, longitude: -82.3597, heading: 0, speed: 0, recorded_at: iso(recorded) });

/** get_driver_position_v2 (00741), at the moment it runs. */
function positionWithAge() {
  const now = serverNow();
  const last = points.filter((p) => p.received > now - 60_000).sort((a, b) => b.recorded - a.recorded)[0];
  return { ...row(last ? last.recorded : heartbeat), age_s: (now - (last ? last.received : heartbeat)) / 1000 };
}
const answerV2 = (handler: () => Response | Promise<Response>) => backend.onPath('/rest/v1/rpc/get_driver_position_v2', handler);

function Probe() {
  const { position, isStale } = useDriverPositionWithCache(RIDE_ID);
  return createElement('span', null, position ? `${isStale ? 'stale' : 'live'} ${position.latitude}` : 'waiting');
}
const shown = () => screenText().split(' ')[0];

function setClocks(clocks: { rider: number; driver: number }) {
  riderAhead = clocks.rider;
  driverAhead = clocks.driver;
  vi.setSystemTime(START + riderAhead);
}

/** Lets the seconds pass one by one. Whenever the rider sees "live", it has to be true. */
async function watch(seconds: number, eachSecond: (second: number) => void = () => {}) {
  const seen: (string | undefined)[] = [];
  for (let s = 1; s <= seconds; s++) {
    eachSecond(s);
    await advance(1_000);
    seen.push(shown());
    if (shown() === 'live') expect(trueAgeMs(), `second ${s}`).toBeLessThanOrEqual(61_000);
  }
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  points = [];
  heartbeat = 0;
  online = true;
  setClocks({ rider: 0, driver: 0 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ driver_id: 'd1' }]));
  answerV2(() => (online ? json([positionWithAge()]) : json({ message: 'down' }, { status: 503 })));
});

afterEach(() => {
  vi.useRealTimers();
});

describe.each([
  ['both phones on time', { rider: 0, driver: 0 }],
  ['the rider an hour ahead', { rider: HOUR, driver: 0 }],
  ['the driver an hour ahead', { rider: 0, driver: HOUR }],
  ['both an hour ahead', { rider: HOUR, driver: HOUR }],
  ['the driver an hour behind', { rider: 0, driver: -HOUR }],
])('%s', (_name, clocks) => {
  beforeEach(() => setClocks(clocks));

  it('opening a ride on a position from two minutes ago shows it as stale from the first second', async () => {
    sendPoint(120_000);
    await renderScreen(Probe);
    expect(new Set(await watch(90))).toEqual(new Set(['stale']));
  });

  it('a driver who is sending is live all the time', async () => {
    sendPoint();
    await renderScreen(Probe);
    expect(new Set(await watch(90, (s) => s % 3 === 0 && sendPoint()))).toEqual(new Set(['live']));
  });

  it('a driver who stops sending turns stale after a minute and does not come back', async () => {
    sendPoint();
    await renderScreen(Probe);
    await watch(30, (s) => s % 3 === 0 && sendPoint());
    const seen = await watch(150);
    expect(seen[55]).toBe('live');
    expect(new Set(seen.slice(61))).toEqual(new Set(['stale']));
  });

  // At a light or at the pickup. 99 of 100 points arrive within 25 s of the one before
  // (production, 30 days to 2026-12-10).
  it.each([10, 25, 50])('a stopped driver is live while a point arrives every %s s', async (every) => {
    sendPoint();
    await renderScreen(Probe);
    expect(new Set(await watch(300, (s) => s % every === 0 && sendPoint()))).toEqual(new Set(['live']));
  });

  it('a stopped driver whose phone only sends heartbeats is live', async () => {
    sendPoint();
    await renderScreen(Probe);
    const seen = await watch(300, (s) => {
      if (s % 50 === 0) heartbeat = serverNow();
    });
    expect(new Set(seen)).toEqual(new Set(['live']));
  });
});

it('a position whose age the server does not know is stale', async () => {
  sendPoint();
  answerV2(() => json([{ ...positionWithAge(), age_s: null }]));
  await renderScreen(Probe);
  expect(new Set(await watch(10))).toEqual(new Set(['stale']));
});

describe('answers that overlap or arrive late', () => {
  const after = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  it('the review\'s case: point, heartbeat, point with nothing new from the driver', async () => {
    // The second question runs after the third, and the point expires between the two.
    setClocks({ rider: 0, driver: HOUR });
    sendPoint(56_950);
    heartbeat = serverNow() - 86_000;
    points[0]!.received = serverNow() - 56_950;
    let n = 0;
    answerV2(async () => {
      n += 1;
      const [runs, travels] = n === 2 ? [1_100, 50] : n === 3 ? [0, 600] : [0, 10];
      await after(runs);
      const answer = positionWithAge();
      await after(travels);
      return json([answer]);
    });
    await renderScreen(Probe);
    const seen = await watch(120);
    expect(new Set(seen.slice(5))).toEqual(new Set(['stale']));
  });

  it('a slow answer is awaited: no newer question overtakes it (TG-356)', async () => {
    // Before TG-356 a tick sent a new question while one was in flight, and an answer to an
    // earlier question could arrive after a newer one. Now there is one question at a time.
    let n = 0;
    answerV2(async () => {
      n += 1;
      if (n !== 2) return json([{ ...row(START + n * 1000, 23.2), age_s: 1 }]);
      await after(2_500);
      return json([{ ...row(START + 2_000, 23.3), age_s: 1 }]);
    });
    sendPoint();
    await renderScreen(Probe);
    await advance(2_100); // the first answer is shown and the second question is in flight
    expect(screenText()).toBe('live 23.2');
    const asked = calls('get_driver_position_v2');
    expect(asked).toBe(2);
    for (let i = 0; i < 8; i++) {
      await advance(250);
      expect(screenText()).toBe('live 23.2');
      expect(calls('get_driver_position_v2')).toBe(asked);
    }
    await advance(500); // the slow answer arrives at 4.5 s, before the next question
    expect(screenText()).toBe('live 23.3');
  });

  it('an answer the phone reads after sleeping ten minutes is ten minutes older', async () => {
    let arrive: (r: Response) => void = () => {};
    answerV2(() => new Promise<Response>((resolve) => { arrive = resolve; }));
    sendPoint();
    await renderScreen(Probe);
    await advance(1_000);
    const answer = positionWithAge();
    vi.setSystemTime(Date.now() + 600_000); // timers and performance.now() stop meanwhile
    arrive(json([answer]));
    await advance(100);
    expect(shown()).toBe('stale');
  });
});

describe('without connection', () => {
  it('turns stale after a minute', async () => {
    sendPoint();
    await renderScreen(Probe);
    await watch(10, (s) => s % 3 === 0 && sendPoint());
    online = false;
    const seen = await watch(70);
    expect(seen[40]).toBe('live');
    expect(shown()).toBe('stale');
  });

  it('turns stale after a minute even if the rider\'s clock is set back', async () => {
    sendPoint();
    await renderScreen(Probe);
    await advance(2_000);
    online = false;
    vi.setSystemTime(Date.now() - HOUR);
    await advance(62_000);
    expect(shown()).toBe('stale');
  });

  it('is stale at once after the phone slept', async () => {
    sendPoint();
    await renderScreen(Probe);
    await advance(2_000);
    expect(shown()).toBe('live');
    online = false;
    vi.setSystemTime(Date.now() + 600_000);
    await advance(1_000);
    expect(shown()).toBe('stale');
  });

  it('reopening the app does not make an old position recent', async () => {
    setClocks({ rider: 0, driver: HOUR });
    sendPoint();
    const first = await renderScreen(Probe);
    await watch(600); // open all along: the phone asked a second ago, the driver stopped 10 min ago
    const saved = await AsyncStorage.getItem(CACHE_KEY);
    await first.unmount();
    await AsyncStorage.setItem(CACHE_KEY, saved!); // the app was killed: nothing cleared it
    online = false;
    await renderScreen(Probe);
    await advance(100); // before the first poll
    expect(shown()).toBe('stale');
    expect(new Set(await watch(10))).toEqual(new Set(['stale']));
  });
});

// Until 00741 is applied the app does what it did before: the date of the sample against this
// phone's clock, right or wrong.
describe('on a server without get_driver_position_v2', () => {
  let recorded = 0;
  beforeEach(() => {
    backend.onPath('/rest/v1/rpc/get_driver_position', (req) =>
      req.path.endsWith('_v2')
        ? json({ code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 })
        : json([row(recorded)]));
  });

  it.each([
    ['from ten seconds ago', -10_000, 0, 'live'],
    ['from two minutes ago', -120_000, 0, 'stale'],
    ['from two minutes ago, by a phone an hour ahead', HOUR - 120_000, 0, 'live'],
    ['from ten seconds ago, seen on a phone an hour ahead', -10_000, HOUR, 'stale'],
  ])('a position %s', async (_name, date, rider, expected) => {
    setClocks({ rider, driver: 0 });
    recorded = START + date;
    await renderScreen(Probe);
    await advance(1_500);
    expect(shown()).toBe(expected);
  });

  it('asks for the new function once per ride, then only for the old one', async () => {
    recorded = START;
    await renderScreen(Probe);
    await advance(10_500);
    expect(calls('get_driver_position_v2')).toBe(1);
    expect(calls('get_driver_position')).toBe(10);
  });
});

it('a failure of the new function is not taken for a missing one', async () => {
  online = false;
  await renderScreen(Probe);
  await advance(5_000);
  expect(calls('get_driver_position_v2')).toBeGreaterThan(3);
  expect(calls('get_driver_position')).toBe(0);
});
