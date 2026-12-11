// The wait at the pickup counts from when the server charges it (00740): a driver who reaches a
// scheduled ride before its hour sees 00:00 and from when it counts, never a negative number.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { formatTime } from '@tricigo/utils';
import { WaitTimer } from '@/components/trip/WaitTimer';

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('the wait timer', () => {
  it('before the agreed hour: 00:00, and from when it counts on Cuba\'s clock', async () => {
    const hour = new Date(Math.ceil((Date.now() + 15 * 60_000) / 60_000) * 60_000);
    await renderScreen(WaitTimer, { startsAt: hour.toISOString(), freeMinutes: 5 });
    await waitFor(() => expect(screenText()).toContain('La espera cuenta desde las'), 3000);
    expect(screenText()).toContain('00:00');
    expect(screenText()).not.toMatch(/-\d/);
    expect(screenText()).toContain(formatTime(hour.toISOString())); // Cuba's clock: formatTime is cubaTimeZone's
    expect(screenText()).not.toContain('Gratis');
  });

  it('once it started: the minutes waited and the free ones left', async () => {
    await renderScreen(WaitTimer, { startsAt: new Date(Date.now() - 2 * 60_000 - 5_000).toISOString(), freeMinutes: 5 });
    await waitFor(() => expect(screenText()).toContain('Gratis'), 3000);
    expect(screenText()).toMatch(/02:0[5-9]/);
    expect(screenText()).toContain('(3 min)');
  });

  it('after the free minutes it says it is charging', async () => {
    await renderScreen(WaitTimer, { startsAt: new Date(Date.now() - 8 * 60_000 - 5_000).toISOString(), freeMinutes: 5 });
    await waitFor(() => expect(screenText()).toContain('Cobrando'), 3000);
    expect(screenText()).toContain('+3 min');
  });
});
