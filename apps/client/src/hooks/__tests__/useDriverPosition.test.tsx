// ============================================================
// How old the driver's position is, with phones whose clocks run ahead (R9-04).
//
// Since 2026-11-01 many phones in Cuba are set an hour ahead by hand. The time
// of a ride's point is the driver's phone's, so comparing it with the server's
// clock made a driver who stopped sending look live for an hour.
//
// The real hook, against a server that answers like production: the last point
// whose own time is less than a minute old, else the last heartbeat.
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

let backend: FakeSupabase;
let riderAhead = 0;
let driverAhead = 0;
let online = true;
let points: { recorded: number; received: number; n: number }[] = [];
let heartbeat = 0;

const serverNow = () => Date.now() - riderAhead;

/** The driver's app sent a point `agoMs` ago (and the server took it as a heartbeat too). */
function sendPoint(agoMs = 0) {
  const received = serverNow() - agoMs;
  points.push({ recorded: received + driverAhead, received, n: points.length });
  // The heartbeat is written as the point lands, a moment after the fix was taken.
  heartbeat = received + 800;
}

function answerPosition() {
  if (!online) return json({ message: 'network' }, { status: 503 });
  const last = points.filter((p) => p.recorded > serverNow() - 60_000).sort((a, b) => b.recorded - a.recorded)[0];
  const row = (n: number, at: number) => [{ latitude: 23.1 + n / 10_000, longitude: -82.36, heading: 0, speed: 0, recorded_at: iso(at) }];
  return json(last ? row(last.n, last.recorded) : row(points.length - 1, heartbeat));
}

function Probe() {
  const { position, isStale } = useDriverPositionWithCache(RIDE_ID);
  return createElement('span', null, position ? (isStale ? 'stale' : 'live') : 'waiting');
}

async function open(clocks: { rider: number; driver: number }) {
  riderAhead = clocks.rider;
  driverAhead = clocks.driver;
  vi.setSystemTime(START + riderAhead);
  noteServerDate(new Date(serverNow()).toUTCString(), Date.now());
}

const askedReceivedAt = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/ride_location_events')).length;

beforeEach(() => {
  vi.useFakeTimers();
  points = [];
  heartbeat = 0;
  online = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ driver_id: 'd1' }]));
  backend.onPath('/rest/v1/rpc/get_driver_position', answerPosition);
  backend.onPath('/rest/v1/ride_location_events', (req) => {
    const asked = new URL(req.path, 'http://x').searchParams.get('recorded_at')?.replace('eq.', '');
    return restRowsResponse(req, points.filter((p) => iso(p.recorded) === asked).map((p) => ({ received_at: iso(p.received) })));
  });
});

afterEach(() => {
  resetServerClock();
  vi.useRealTimers();
});

describe('opening a ride', () => {
  const clocks = {
    'both phones on time': { rider: 0, driver: 0 },
    'the rider an hour ahead': { rider: HOUR, driver: 0 },
    'the driver an hour ahead': { rider: 0, driver: HOUR },
    'both an hour ahead': { rider: HOUR, driver: HOUR },
  };

  for (const [name, skew] of Object.entries(clocks)) {
    it(`${name}: a position from 5 seconds ago is live, one from two minutes ago is not`, async () => {
      await open(skew);
      sendPoint(5_000);
      const recent = await renderScreen(Probe);
      await advance(3_000);
      expect(screenText()).toBe('live');
      await recent.unmount();

      points = [];
      sendPoint(120_000);
      await renderScreen(Probe);
      await advance(3_000);
      expect(screenText()).toBe('stale');
    });
  }
});

describe('while the ride is open', () => {
  it('a driver an hour ahead who keeps sending is live, and the server is asked once', async () => {
    await open({ rider: HOUR, driver: HOUR });
    sendPoint();
    await renderScreen(Probe);
    for (let i = 0; i < 40; i++) {
      await advance(3_000);
      expect(screenText()).toBe('live');
      sendPoint();
    }
    expect(askedReceivedAt()).toBe(1);
  });

  it.each([['on time', 0], ['an hour ahead', HOUR]])(
    'a driver %s who stops sending turns stale after a minute, and stays so',
    async (_name, ahead) => {
      await open({ rider: 0, driver: ahead });
      sendPoint();
      await renderScreen(Probe);
      await advance(3_000);
      sendPoint();
      await advance(50_000);
      expect(screenText()).toBe('live');
      // On time, the answer now changes from the point to the heartbeat: a new time, not a new position.
      for (let i = 0; i < 10; i++) {
        await advance(i === 0 ? 14_000 : 5_000);
        expect(screenText()).toBe('stale');
      }
    },
  );

  it('turns stale when the rider loses the connection', async () => {
    await open({ rider: 0, driver: HOUR });
    sendPoint();
    await renderScreen(Probe);
    await advance(3_000);
    expect(screenText()).toBe('live');
    online = false;
    await advance(70_000);
    expect(screenText()).toBe('stale');
  });

  it('after a gap, a position new to the rider but three minutes old is stale', async () => {
    await open({ rider: HOUR, driver: HOUR });
    sendPoint();
    await renderScreen(Probe);
    await advance(3_000);
    online = false;
    await advance(120_000);
    sendPoint(); // the last one before the driver's phone died
    await advance(180_000);
    online = true;
    await advance(5_000);
    expect(screenText()).toBe('stale');
    sendPoint();
    await advance(2_000);
    expect(screenText()).toBe('live');
  });
});
