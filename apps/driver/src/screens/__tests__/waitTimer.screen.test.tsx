// The wait at the pickup counts from when the server charges it (00740): a driver who reaches a
// scheduled ride before its hour sees 00:00 and from when it counts, never a negative number. The
// box itself is master's (TG-96 point 13): the server's rules, in three rows that never move.
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { formatTime } from '@tricigo/utils';
import { WaitTimer } from '@/components/trip/WaitTimer';
import type { WaitRules } from '@/utils/waitReading';

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

beforeEach(() => {
  installFakeSupabase().onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

const rules: WaitRules = { freeMinutes: 5, maxBillableMinutes: 20, serviceRate: 79, bands: [] };
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

describe('the wait timer of a scheduled ride', () => {
  it('reached before the agreed hour: 00:00, and from when it counts on Cuba\'s clock', async () => {
    const hour = new Date(Math.ceil((Date.now() + 15 * 60_000) / 60_000) * 60_000);
    await renderScreen(WaitTimer, { arrivedAt: ago(60_000), scheduledAt: hour.toISOString(), rules });
    await waitFor(() => expect(screenText()).toContain('La espera cuenta desde las'), 3000);
    expect(screenText()).toContain('00:00');
    expect(screenText()).not.toMatch(/-\d/);
    expect(screenText()).toContain(formatTime(hour.toISOString())); // Cuba's clock: formatTime is cubaTimeZone's
    expect(screenText()).toContain('Los primeros 5 min son gratis');
    expect(screenText()).not.toContain('Espera gratis');
  });

  it('reached early and the hour passed: it counts from the hour, not from the arrival', async () => {
    await renderScreen(WaitTimer, { arrivedAt: ago(15 * 60_000), scheduledAt: ago(2 * 60_000 + 5_000), rules });
    await waitFor(() => expect(screenText()).toContain('Espera gratis: quedan'), 3000);
    expect(screenText()).toMatch(/02:0[5-9]/);
    expect(screenText()).toMatch(/quedan 02:5[0-5]/);
    expect(screenText()).not.toContain('Pasado el tiempo gratis');
  });

  it('reached after the hour: it counts from the arrival', async () => {
    await renderScreen(WaitTimer, { arrivedAt: ago(8 * 60_000 + 5_000), scheduledAt: ago(30 * 60_000), rules });
    await waitFor(() => expect(screenText()).toContain('Pasado el tiempo gratis: 3 min'), 3000);
    expect(screenText()).toMatch(/08:0[5-9]/);
  });

  it('a ride asked for now counts from the arrival, as before', async () => {
    await renderScreen(WaitTimer, { arrivedAt: ago(2 * 60_000 + 5_000), scheduledAt: null, rules });
    await waitFor(() => expect(screenText()).toContain('Espera gratis: quedan'), 3000);
    expect(screenText()).toMatch(/02:0[5-9]/);
  });
});
