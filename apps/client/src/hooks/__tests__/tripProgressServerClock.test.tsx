// ============================================================
// R9-04: the arrival time the rider sees comes from the server's clock.
//
// Since 2026-11-01 many phones in Cuba have the clock set an hour ahead by hand
// (Android kept the old DST rule). Their wall clock looks right but their UTC
// time is an hour ahead, so "Llegas ~2:28 a. m." showed with the clock at 1:27.
// serverNowMs() (packages/api/src/serverClock.ts) corrects for that with the
// Date header of every Supabase response, and installServerClock() (app/_layout.tsx)
// hands it to formatArrivalTime and the other helpers of @tricigo/utils.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { asScreenText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { formatArrivalTime, setClockSource } from '@tricigo/utils';
import { installServerClock, noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { useTripProgress } from '../useTripProgress';

const SERVER_NOW = Date.parse('2026-12-04T05:27:00Z'); // 1:27 a. m. in Havana
const PHONE_NOW = SERVER_NOW + 60 * 60 * 1000; // the phone's UTC is an hour ahead

function Probe() {
  const progress = useTripProgress({
    driverLocation: null,
    routeCoordinates: null,
    totalDistanceM: null,
    etaMinutes: 10,
    rideStatus: 'in_progress',
  });
  return createElement('span', null, `arrival:${progress.arrivalTime}`);
}

describe('useTripProgress arrival time', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(PHONE_NOW);
    installServerClock();
    // A Supabase response carried the server's time.
    noteServerDate(new Date(SERVER_NOW).toUTCString(), PHONE_NOW);
  });
  afterEach(() => {
    resetServerClock();
    setClockSource(null);
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it("uses the server's clock when the phone's clock is an hour ahead", async () => {
    await renderScreen(Probe);
    const expected = asScreenText(formatArrivalTime(10, new Date(SERVER_NOW)));
    const phoneBased = asScreenText(formatArrivalTime(10, new Date(PHONE_NOW)));
    expect(expected).not.toBe(phoneBased);
    expect(screenText()).toContain(`arrival:${expected}`);
    expect(screenText()).not.toContain(phoneBased);
  });

  it("keeps the phone's clock when it agrees with the server", async () => {
    resetServerClock();
    noteServerDate(new Date(PHONE_NOW).toUTCString(), PHONE_NOW);
    await renderScreen(Probe);
    expect(screenText()).toContain(`arrival:${asScreenText(formatArrivalTime(10, new Date(PHONE_NOW)))}`);
  });
});
