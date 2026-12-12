// ============================================================
// R9-04: the arrival time the rider sees comes from the phone's own clock.
//
// Since 2026-11-01 many phones in Cuba have the clock set an hour ahead by hand:
// the clock looks right but its UTC is an hour ahead, and "Llegas ~2:28 a. m."
// shows with the clock at 1:27. Correcting it with the offset guessed from the
// Date header of the answers (serverNowMs, packages/api/src/serverClock.ts) was
// left out on 2026-12-10: after a late answer, a sleep or a change of the hour,
// the guess moved the arrival until the next quick answer. So the arrival reads
// the phone's clock even after an answer said the server's is an hour behind.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { asScreenText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { formatArrivalTime } from '@tricigo/utils';
import { noteServerDate, resetServerClock, serverClockOffsetMs } from '@tricigo/api/serverClock';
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
    // A Supabase response carried the server's time, an hour behind the phone's.
    noteServerDate(new Date(SERVER_NOW).toUTCString(), PHONE_NOW);
  });
  afterEach(() => {
    resetServerClock();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it("uses the phone's clock even when the server's is an hour behind", async () => {
    expect(serverClockOffsetMs()).not.toBe(0);
    await renderScreen(Probe);
    const phoneBased = asScreenText(formatArrivalTime(10, new Date(PHONE_NOW)));
    const serverBased = asScreenText(formatArrivalTime(10, new Date(SERVER_NOW)));
    expect(phoneBased).not.toBe(serverBased);
    expect(screenText()).toContain(`arrival:${phoneBased}`);
    expect(screenText()).not.toContain(serverBased);
  });

  // The three cases of the review of #1319 (pr1319-r4) in which the guessed offset was wrong
  // until the next quick answer. With the phone's clock nothing of them reaches the screen.
  it.each([
    ['an old answer, with the phone 30 min 10 s behind', -(30 * 60 + 10) * 1000, 12_000],
    ['the hour set back while a request was open and the phone asleep', (29 * 60 + 50) * 1000, 12_000],
    ['the phone set right, then 31 min asleep before any answer', 0, 31 * 60_000],
  ])('%s: the arrival is the phone time plus the ETA', async (_case, phoneAheadMs, answerAgeMs) => {
    resetServerClock();
    noteServerDate(new Date(PHONE_NOW - phoneAheadMs - answerAgeMs).toUTCString(), PHONE_NOW);
    expect(Math.abs(serverClockOffsetMs())).toBeGreaterThan(29 * 60_000); // the guess is half an hour off
    await renderScreen(Probe);
    expect(screenText()).toContain(`arrival:${asScreenText(formatArrivalTime(10, new Date(PHONE_NOW)))}`);
  });
});
