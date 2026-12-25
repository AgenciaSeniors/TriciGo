// ============================================================
// The price of a ride for later follows the forecast (00832), on the web.
//
// The server lowers it by itself, and asks before raising it. The question is in the
// detail of the ride, with the price of now and the one with bad weather; the list says
// that it is waiting, and its notice opens the detail.
//
// Real below the screens, over a fake backend that answers as the migration does.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { AppNotification } from '@tricigo/types';
import { notificationHref } from '@/lib/inboxLink';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b03', phone: '+5355550199' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  usePathname: () => '/rides',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/image', () => ({ default: ({ alt }: { alt: string }) => <img alt={alt} /> }));
vi.mock('next/dynamic', () => ({ default: () => () => null })); // the map needs a real browser
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import RideDetailPage from '@/app/rides/[id]/page';
import RidesPage from '@/app/rides/page';

vi.setConfig({ testTimeout: 30_000 });
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const CHANGE_ID = '44444444-4444-4444-8444-444444444444';
const t = (key: string, values?: Record<string, unknown>) => tr(`schedule.${key}`, { ns: 'common', ...values });

let backend: FakeSupabase;
let ride: Record<string, unknown>;
let change: { id: string; ride_id: string; status: string; pays_before_cup: number; pays_after_cup: number } | null;
/** What the server answers to an answer; null: what 00832 does. */
let refusal: (() => Response) | null;

const answers = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/answer_scheduled_price_change')).map((r) => r.body);
const buttons = () => queryAllButtons(/^(Aceptar|Seguir en) /).map((b) => b.textContent);

beforeEach(async () => {
  ride = {
    id: RIDE_ID, customer_id: RIDER.id, driver_id: null, status: 'searching', is_scheduled: true, scheduled_notified: false,
    scheduled_at: new Date(Date.now() + 20 * 3_600_000).toISOString(), ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', estimated_fare_cup: 2463, estimated_fare_trc: 2463, discount_amount_cup: 0,
    surge_multiplier: 1, estimated_distance_m: 3200, estimated_duration_s: 1920, created_at: new Date().toISOString(),
  };
  change = { id: CHANGE_ID, ride_id: RIDE_ID, status: 'asked', pays_before_cup: 2463, pays_after_cup: 4187 };
  refusal = null;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, new URLSearchParams(req.path.split('?')[1]).get('status')?.startsWith('in.') ? [] : [ride]));
  backend.onPath('/rest/v1/rpc/get_my_scheduled_price_changes', () => json(change ? [change] : []));
  backend.onPath('/rest/v1/rpc/answer_scheduled_price_change', (req) => {
    const body = req.body as { p_change_id: string; p_accept: boolean };
    if (refusal) return refusal();
    if (!change || body.p_change_id !== change.id) return json({ error: 'question_gone' });
    if (!body.p_accept) {
      change = null;
      return json({ status: 'declined', pays_cup: 2463 });
    }
    change = { ...change, status: 'accepted' };
    ride = { ...ride, estimated_fare_cup: 4187, estimated_fare_trc: 4187, surge_multiplier: 1.7 };
    return json({ status: 'accepted', pays_cup: 4187 });
  });
  await backend.signIn(RIDER);
});

async function openDetail() {
  await renderScreen(RideDetailPage);
  await waitFor(() => expect(screenText()).toContain(t('done_title')));
}

describe('web, the price of a ride for later', () => {
  it('bad weather is expected: both prices, and nothing is sent without a press', async () => {
    await openDetail();
    await waitFor(() => expect(screenText()).toContain(t('price_ask_body', { before: '2,463 CUP', after: '4,187 CUP' })));
    expect(screenText()).toContain(t('price_ask_title'));
    expect(buttons()).toEqual(['Aceptar 4,187 CUP', 'Seguir en 2,463 CUP']);
    expect(answers()).toEqual([]);
  });

  it('yes: the ride shows its new price and the question goes', async () => {
    await openDetail();
    await waitFor(() => expect(buttons()).toHaveLength(2));
    await press(getButton('Aceptar 4,187 CUP'));
    expect(answers()).toEqual([{ p_change_id: CHANGE_ID, p_accept: true }]);
    await waitFor(() => expect(screenText()).toContain(t('price_accepted', { after: '4,187 CUP' })));
    await waitFor(() => expect(screenText()).not.toContain('2,463 CUP')); // the total of the detail too
    expect(buttons()).toEqual([]);
  });

  it('no: the price stays and the question goes', async () => {
    await openDetail();
    await waitFor(() => expect(buttons()).toHaveLength(2));
    await press(getButton('Seguir en 2,463 CUP'));
    expect(answers()).toEqual([{ p_change_id: CHANGE_ID, p_accept: false }]);
    await waitFor(() => expect(buttons()).toEqual([]));
    expect(screenText()).toContain('2,463 CUP');
    expect(screenText()).not.toContain('4,187 CUP');
  });

  it('a ride paid with TriciCoin asks in TriciCoin', async () => {
    ride = { ...ride, payment_method: 'tricicoin' };
    await openDetail();
    await waitFor(() => expect(buttons()).toEqual(['Aceptar 4,187 TriciCoin', 'Seguir en 2,463 TriciCoin']));
  });

  it('it went down: it says so and asks nothing', async () => {
    change = { ...change!, status: 'lowered', pays_before_cup: 4187, pays_after_cup: 2463 };
    await openDetail();
    await waitFor(() => expect(screenText()).toContain(t('price_lowered', { before: '4,187 CUP', after: '2,463 CUP' })));
    expect(buttons()).toEqual([]);
  });

  it.each([
    ['the forecast changed meanwhile', () => { change = null; return json({ error: 'question_gone' }); }, 'price_answer_gone', 0],
    ['a driver is about to get it', () => { change = null; return json({ error: 'too_late' }); }, 'price_answer_gone', 0],
    ['the balance does not cover it', () => json({ error: 'rider_balance_too_low' }), 'price_answer_balance', 2],
    ['the connection fails', () => json({ message: 'down' }, { status: 500 }), 'price_answer_failed', 2],
  ])('%s: it says why, and the price is the same', async (_name, answer, key, left) => {
    refusal = answer;
    await openDetail();
    await waitFor(() => expect(buttons()).toHaveLength(2));
    await press(getButton('Aceptar 4,187 CUP'));
    await waitFor(() => expect(screenText()).toContain(t(key)));
    expect(buttons()).toHaveLength(left);
    expect(screenText()).not.toContain(t('price_accepted', { after: '4,187 CUP' }));
  });

  it('the ride changed: it asks again with the prices of now', async () => {
    refusal = () => {
      change = { ...change!, id: '55555555-5555-4555-8555-555555555555', pays_before_cup: 2963, pays_after_cup: 5037 };
      return json({ error: 'price_changed' });
    };
    await openDetail();
    await waitFor(() => expect(buttons()).toHaveLength(2));
    await press(getButton('Aceptar 4,187 CUP'));
    await waitFor(() => expect(buttons()).toEqual(['Aceptar 5,037 CUP', 'Seguir en 2,963 CUP']));
    expect(screenText()).toContain(t('price_answer_changed'));
    refusal = null;
    await press(getButton('Aceptar 5,037 CUP'));
    expect(answers().at(-1)).toEqual({ p_change_id: '55555555-5555-4555-8555-555555555555', p_accept: true });
  });

  it('a yes whose reply is lost: the detail shows that it arrived', async () => {
    refusal = () => {
      change = { ...change!, status: 'accepted' };
      return json({ message: 'gateway' }, { status: 502 });
    };
    await openDetail();
    await waitFor(() => expect(buttons()).toHaveLength(2));
    await press(getButton('Aceptar 4,187 CUP'));
    await waitFor(() => expect(screenText()).toContain(t('price_accepted', { after: '4,187 CUP' })));
  });

  it('the question that comes with the detail open appears on return', async () => {
    const later = change;
    change = null;
    await openDetail();
    expect(buttons()).toEqual([]);
    change = later;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(buttons()).toHaveLength(2));
  });

  it('a server without 00832 shows the ride as always', async () => {
    backend.onPath('/rest/v1/rpc/get_my_scheduled_price_changes', () =>
      json({ code: 'PGRST202', message: 'Could not find the function public.get_my_scheduled_price_changes in the schema cache' }, { status: 404 }));
    await openDetail();
    await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rpc/get_my_scheduled_price_changes'))).toBe(true));
    expect(buttons()).toEqual([]);
  });

  it('the list says which ride waits for an answer, and only that one', async () => {
    await renderScreen(RidesPage);
    await waitFor(() => expect(screenText()).toContain(t('price_ask_list')));
    change = { ...change!, status: 'accepted' };
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).not.toContain(t('price_ask_list')));
  });

  it('its notice opens the detail of the ride; any other of a ride, the live page', () => {
    const notice = (event: string) => ({ type: 'ride', data: { type: 'ride', ride_id: RIDE_ID, event } }) as unknown as AppNotification;
    expect(notificationHref(notice('scheduled_price_up'))).toBe(`/rides/${RIDE_ID}`);
    expect(notificationHref(notice('scheduled_price_down'))).toBe(`/rides/${RIDE_ID}`);
    expect(notificationHref(notice('scheduled_late'))).toBe(`/track/${RIDE_ID}`);
  });
});
