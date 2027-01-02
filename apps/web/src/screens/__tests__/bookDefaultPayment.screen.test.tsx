// /book starts with the payment of Settings (customer_profiles.default_payment_method), as the app does
// (TG-18). It used to start with the last one used in that browser, by whichever account used it.
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { act } from 'react';
import { getButton, getByText, isDisabled, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 40_000 });
const WAIT_MS = 15_000;
const MOTO = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug: 'moto_standard', name_es: 'Moto', is_active: true,
  base_fare_cup: 200, per_km_rate_cup: 90, per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 1,
};
const COMPANY = {
  id: '22222222-2222-4222-8222-222222222222', name: 'Empresa Prueba', status: 'approved', monthly_budget_trc: 0,
  current_month_spent: 0, per_ride_cap_trc: 0, allowed_service_types: [], created_by: RIDER.id,
};
const web = (key: string) => tr(key, { ns: 'web' });
const CASH = web('book.wallet_short_pay_cash');
const TRICICOIN = web('book.pay_tricicoin_aria');
const MIXED = web('track.paid_mixed_label');

let backend: FakeSupabase;
/** How the profile answers: the payment saved in Settings, or nothing at all. */
let profile: () => Promise<string | null>;

const chosen = (name: string) => getButton(name).getAttribute('aria-pressed') === 'true';
const ready = () => waitFor(() => { getButton(CASH); expect(isDisabled(getRequestButton())).toBe(false); }, WAIT_MS);
/** The profile waits until the test lets it answer. */
function held(method: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  profile = async () => { await gate; return method; };
  return () => act(async () => { release(); });
}

beforeEach(async () => {
  localStorage.clear();
  window.history.replaceState({}, '', '/book?service=moto_standard');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
  profile = async () => 'tricicoin';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, req.path.includes('key=eq.guest_rides_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO] : []));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 50_000, held_balance: 0 }]));
  backend.onPath('/rest/v1/customer_profiles', async (req) => {
    const default_payment_method = await profile();
    return default_payment_method ? restRowsResponse(req, [{ id: 'cp1', user_id: RIDER.id, default_payment_method }]) : json({ message: 'down' }, { status: 500 });
  });
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ corporate_accounts: COMPANY, corporate_account: COMPANY, role: 'employee', is_active: true }]));
  await backend.signIn(RIDER);
});

it('asks for the ride with the payment of Settings, whatever this browser used before', async () => {
  localStorage.setItem('tricigo_payment_method', 'cash');
  await renderScreen(BookPage);
  await ready();
  await waitFor(() => expect(chosen(TRICICOIN)).toBe(true));
  await press(getRequestButton());
  const sent = await waitFor(() => {
    const post = backend.requests.find((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    if (!post) throw new Error('not requested yet');
    return [post.body].flat()[0];
  }, WAIT_MS);
  expect(sent).toMatchObject({ payment_method: 'tricicoin' });
});

it('leaves the one picked for this ride, also before Settings answers', async () => {
  const answer = held('tricicoin');
  await renderScreen(BookPage);
  await ready();
  expect(chosen(CASH)).toBe(true);
  await press(getButton(MIXED));
  await answer();
  // The companies are read after the profile: by then it has answered.
  await waitFor(() => getByText('Empresa Prueba'), WAIT_MS);
  expect(chosen(MIXED)).toBe(true);
});

it('pays as the ride it replaces when it comes from «Cambiar a Moto»', async () => {
  const draft = JSON.parse(sessionStorage.getItem('tricigo_book_draft')!) as object;
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ ...draft, paymentMethod: 'mixed', walletRatio: 0.3 }));
  await renderScreen(BookPage);
  await ready();
  await waitFor(() => getByText('Empresa Prueba'), WAIT_MS);
  expect(chosen(MIXED)).toBe(true);
  expect(document.querySelector<HTMLInputElement>('#book-wallet-share')!.value).toBe('30');
});

it('goes back to it when the company stops paying', async () => {
  await renderScreen(BookPage);
  await ready();
  await press(await waitFor(() => getByText('Empresa Prueba').closest('button')!, WAIT_MS));
  await press(getButton(web('book.personal')));
  expect(chosen(TRICICOIN)).toBe(true);
});

it('a split payment in Settings does not drop who the ride is for', async () => {
  const answer = held('mixed');
  await renderScreen(BookPage);
  await ready();
  await press(await waitFor(() => getButton(web('guest_ride.guest')), WAIT_MS));
  await answer();
  await waitFor(() => getByText('Empresa Prueba'), WAIT_MS);
  expect(chosen(CASH)).toBe(true);
  expect(chosen(web('guest_ride.guest'))).toBe(true);
});

it('is cash while Settings cannot be read', async () => {
  profile = async () => null;
  await renderScreen(BookPage);
  await ready();
  expect(chosen(CASH)).toBe(true);
});
