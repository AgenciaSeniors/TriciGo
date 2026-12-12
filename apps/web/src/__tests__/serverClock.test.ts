// The web works out its times with the server's clock (R9-04): app/providers.tsx installs it when the
// module loads, so the arrival time on /track and "Hoy" / "Ayer" are right on a computer an hour off.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { clockNowMs, formatArrivalTime } from '@tricigo/utils';
import '@/app/providers';

const SERVER_NOW = Date.parse('2026-12-10T05:27:00Z'); // 1:27 a. m. in Cuba
const COMPUTER_NOW = SERVER_NOW + 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(COMPUTER_NOW);
});
afterEach(() => {
  resetServerClock();
  vi.useRealTimers();
});

describe('the clock of the web', () => {
  it('is the server clock once a response said the time', () => {
    noteServerDate(new Date(SERVER_NOW).toUTCString(), COMPUTER_NOW);
    // The Date header has no milliseconds: the clock takes the middle of its second.
    expect(clockNowMs()).toBe(SERVER_NOW + 500);
    expect(formatArrivalTime(1)).toMatch(/^1:28\s?a\.\s?m\.$/);
  });

  it('is the computer clock before the first response', () => {
    expect(clockNowMs()).toBe(COMPUTER_NOW);
  });
});
