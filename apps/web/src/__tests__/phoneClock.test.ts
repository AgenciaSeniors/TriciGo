// The web shows its times on the computer's own clock (R9-04). #1319 had app/providers.tsx install
// the server's clock, guessed from the Date header of each answer, for the arrival time on /track
// and "Hoy" / "Ayer"; the guess went wrong after a late answer, a sleep or a change of the hour, so
// on 2026-12-10 the rider's screens went back to the device's clock. Loading the providers installs
// no clock: an answer that says the server is an hour behind changes none of these times.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteServerDate, resetServerClock, serverClockOffsetMs } from '@tricigo/api/serverClock';
import { formatArrivalTime, formatTimestamp } from '@tricigo/utils';
import '@/app/providers';

const SERVER_NOW = Date.parse('2026-12-10T05:27:00Z'); // 1:27 a. m. in Cuba
const COMPUTER_NOW = SERVER_NOW + 60 * 60_000; // 2:27 a. m. on a computer an hour ahead

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(COMPUTER_NOW);
});
afterEach(() => {
  resetServerClock();
  vi.useRealTimers();
});

describe('the clock of the web', () => {
  it("is the computer's, even after a response said the server is an hour behind", () => {
    noteServerDate(new Date(SERVER_NOW).toUTCString(), COMPUTER_NOW);
    expect(serverClockOffsetMs()).not.toBe(0);
    expect(formatArrivalTime(1)).toMatch(/^2:28\s?a\.\s?m\.$/);
    expect(formatTimestamp(new Date(COMPUTER_NOW - 60_000).toISOString(), 'relative')).toBe('hace 1 min');
  });

  it("is the computer's before the first response", () => {
    expect(formatArrivalTime(1)).toMatch(/^2:28\s?a\.\s?m\.$/);
  });
});
