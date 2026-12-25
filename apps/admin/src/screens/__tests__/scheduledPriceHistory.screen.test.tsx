// How the forecast moved the price of a scheduled ride (00832), in its detail: support has to be able to say
// why a rider pays something else than what they booked.
import { beforeEach, describe, expect, it } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { ScheduledPriceHistory } from '@/components/panel/ScheduledPriceHistory';

const row = (id: string, status: string, before: number, after: number) => ({
  id, status, multiplier_before: 1, multiplier_after: 1.7, pays_before_cup: before, pays_after_cup: after,
  created_at: '2026-12-26T14:00:00Z', answered_at: null,
});
let backend: FakeSupabase;
beforeEach(() => { backend = installFakeSupabase(); });
const Screen = () => <ScheduledPriceHistory rideId="ride-1" />;
const asked = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/admin_scheduled_price_changes'));

describe('panel, the price of a scheduled ride', () => {
  it('says every change in order, with what the rider pays', async () => {
    backend.onPath('/rest/v1/rpc/admin_scheduled_price_changes', () =>
      json([row('1', 'withdrawn', 2463, 3202), row('2', 'accepted', 2463, 4187), row('3', 'lowered', 4187, 2463), row('4', 'declined', 2463, 5419), row('5', 'asked', 1, 2)]));
    await renderScreen(Screen);
    const lines = [
      tr('rides.price_forecast_withdrawn', { ns: 'admin', before: '2,463 CUP', after: '3,202 CUP' }),
      tr('rides.price_forecast_accepted', { ns: 'admin', before: '2,463 CUP', after: '4,187 CUP' }),
      tr('rides.price_forecast_lowered', { ns: 'admin', before: '4,187 CUP', after: '2,463 CUP' }),
      tr('rides.price_forecast_declined', { ns: 'admin', before: '2,463 CUP', after: '5,419 CUP' }),
      tr('rides.price_forecast_asked', { ns: 'admin', before: '1 CUP', after: '2 CUP' }),
    ];
    await waitFor(() => expect(screenText()).toContain(lines[4]));
    const at = lines.map((line) => screenText().indexOf(line));
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[0]).toBeGreaterThan(-1);
    expect(asked()[0]!.body).toEqual({ p_ride_id: 'ride-1' });
  });

  it.each([
    ['a ride without changes', () => json([])],
    ['a server without 00832', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 })],
    ['a failed read', () => json({ message: 'down' }, { status: 500 })],
  ])('%s: nothing is shown', async (_name, answer) => {
    backend.onPath('/rest/v1/rpc/admin_scheduled_price_changes', answer);
    await renderScreen(Screen);
    await waitFor(() => expect(asked()).toHaveLength(1));
    expect(screenText().trim()).toBe('');
  });
});
