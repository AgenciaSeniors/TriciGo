// A tip whose answer was lost had been charged, and the person now picks another amount (00818): the
// server refuses it, and the page says what was charged instead of offering the tip once more.
import { act, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/rides/33333333-3333-4333-8333-333333333333',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));

import RideDetailPage from '@/app/rides/[id]/page';
import { TipFlow } from '@/components/TipFlow';

const ANA = '11111111-1111-4111-8111-111111111111';

it('says which tip was charged and takes no other', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = installFakeSupabase();
  await backend.signIn({ id: ANA });
  let answers = 0;
  backend.onPath('/rest/v1/rpc/add_tip_once', () => {
    if (++answers === 1) throw new TypeError('Failed to fetch');
    return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: '100' }, { status: 400 });
  });
  await renderScreen(() => <TipFlow rideId="44444444-4444-4444-8444-444444444444" userId={ANA} fareCup={1000} />);
  await press(getButton(/^10%/));
  await press(await waitFor(() => getButton(/^20%/)));
  await waitFor(() => expect(screenText()).toContain(tr('ride.tip_already_sent', { ns: 'rider' })));
  expect(screenText()).toContain(tr('ride.tip_already_sent_detail', { ns: 'rider', amount: '100 TriciCoin' }));
  expect(queryAllButtons(/./)).toHaveLength(0);
  expect(answers).toBe(2);
});

// Review of #2090: the page went on with the total of before the tip.
it('the total of the ride has the tip after the person has read it, and the form does not come back', { timeout: 30_000 }, async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: ANA });
  const ride = {
    id: '33333333-3333-4333-8333-333333333333', customer_id: ANA, driver_id: null, service_type: 'triciclo_basico', ride_mode: 'passenger',
    payment_method: 'tricicoin', status: 'completed', pickup_address: 'Capitolio, Centro Habana', dropoff_address: 'Hotel Nacional, Vedado',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    estimated_fare_cup: 1000, estimated_fare_trc: 1000, final_fare_cup: 1000, final_fare_trc: 1000, discount_amount_cup: 0,
    cancellation_fee_cup: 0, wait_time_charge_cup: 0, tip_amount: 0, surge_multiplier: 1, estimated_distance_m: 2600, estimated_duration_s: 600,
    created_at: '2026-12-08T15:00:00Z', completed_at: '2026-12-08T15:30:00Z', is_scheduled: false, scheduled_at: null,
  };
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  backend.onPath('/rest/v1/rpc/add_tip_once', () => {
    if (!ride.tip_amount) {
      ride.tip_amount = 100;
      throw new TypeError('Failed to fetch');
    }
    return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: '100' }, { status: 400 });
  });
  await renderScreen(RideDetailPage);
  await press(await waitFor(() => getButton(/^10%/)));
  await press(await waitFor(() => getButton(/^20%/)));
  await waitFor(() => expect(screenText()).toContain(tr('ride.tip_already_sent', { ns: 'rider' })));
  await waitFor(() => expect(screenText()).toContain('1,100 CUP'), 9_000);
  expect(queryAllButtons(/^\d+%/)).toHaveLength(0);
});

// Review of #2090, tip-once-v3 B2: after a lost answer, two chips pressed before the page could disable
// them. The second one waited on the first and then started a tip of its own: [100, 150] was charged
// while the page said that only 100 had been.
it('two chips pressed at once after a lost answer charge nothing more', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const backend = installFakeSupabase();
  await backend.signIn({ id: ANA });
  const charged: Array<{ attempt: string; amount: number }> = [];
  backend.onPath('/rest/v1/rpc/add_tip_once', (req) => {
    const body = req.body as { p_attempt_id: string; p_amount: number };
    const known = charged.find((tip) => tip.attempt === body.p_attempt_id);
    if (known && known.amount !== body.p_amount) {
      return json({ code: 'P0001', message: 'Tu propina anterior ya se había enviado. No te cobramos otra.', details: 'tip_attempt_conflict', hint: String(known.amount) }, { status: 400 });
    }
    if (!known) charged.push({ attempt: body.p_attempt_id, amount: body.p_amount });
    if (charged.length === 1 && !known) throw new TypeError('Failed to fetch');
    return json(`tip-${charged.length}`);
  });
  await renderScreen(() => <TipFlow rideId="44444444-4444-4444-8444-444444444445" userId={ANA} fareCup={1000} />);
  await press(getButton(/^10%/));
  const twenty = await waitFor(() => getButton(/^20%/));
  const fifteen = getButton(/^15%/);
  await act(async () => {
    twenty.click();
    fifteen.click();
  });
  await waitFor(() => expect(screenText()).toContain(tr('ride.tip_already_sent', { ns: 'rider' })));
  expect(screenText()).toContain(tr('ride.tip_already_sent_detail', { ns: 'rider', amount: '100 TriciCoin' }));
  expect(charged.map((tip) => tip.amount)).toEqual([100]);
  expect(new Set(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/add_tip_once')).map((r) => (r.body as { p_attempt_id: string }).p_attempt_id)).size).toBe(1);
});
