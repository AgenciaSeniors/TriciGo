// What /book sends is what the rider confirmed: its discount, its vehicle and payment, and one ride
// for each time they asked (review of TG-10 and TG-18).
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
const RIDER = vi.hoisted(() => ({ id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b03', phone: '+5355550199' }));
vi.mock('next/navigation', () => ({ useRouter: () => navigation.router, useSearchParams: () => new URLSearchParams(), usePathname: () => '/book' }));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }) }));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

vi.setConfig({ testTimeout: 40_000 });
const WAIT_MS = 10_000;
const TRICYCLE = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5c', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 4000, max_passengers: 4,
};
const MOTO = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5e', slug: 'moto_standard', name_es: 'Moto', is_active: true,
  base_fare_cup: 200, per_km_rate_cup: 90, per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 1,
};
const book = (key: string, options?: Record<string, unknown>) => tr(`book.${key}`, { ns: 'web', ...options });

let backend: FakeSupabase;
let minFare: number;
let flags: string[];
let config: Record<string, unknown>;
let balance: number;
const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides')).map((r) => r.body as Record<string, unknown>);
const promoCalls = () => backend.requests.filter((r) => r.path.includes('/rpc/validate_promo_code')).map((r) => (r.body as { p_fare_amount: number }).p_fare_amount);
const pick = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('.book-service-pick')].find((b) => name.test(b.textContent ?? ''))!;

beforeEach(async () => {
  navigation.router.push.mockReset();
  sessionStorage.clear();
  localStorage.clear();
  minFare = 4000;
  flags = [];
  config = {};
  balance = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => json({
    valid: true, promotion: { id: 'a1b2c3d4-1111-4111-8111-111111111111', code: 'DIEZ' }, promotion_id: 'a1b2c3d4-1111-4111-8111-111111111111',
    discount_amount: Math.round((req.body as { p_fare_amount: number }).p_fare_amount / 10),
  }));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, flags.some((f) => req.path.includes(`key=eq.${f}`)) ? [{ value: true }] : []));
  backend.onPath('/rest/v1/platform_config', (req) => {
    const key = Object.keys(config).find((k) => req.path.includes(`key=eq.${k}`));
    return restRowsResponse(req, key ? [{ value: config[key] }] : []);
  });
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null }]));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req,
    req.path.includes('slug=eq.triciclo_basico') ? [{ ...TRICYCLE, min_fare_cup: minFare }] : req.path.includes('slug=eq.moto_standard') ? [MOTO] : []));
  backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST'
    ? json({ ...(req.body as object), status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
    : emptyRestResponse(req)));
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
});

async function open() {
  await renderScreen(BookPage);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
}
/** The next price waits until it is let go. */
function holdThePrice() {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const asked = { now: false };
  backend.onPath('/rest/v1/pricing_rules', async (req) => {
    if (!asked.now) { asked.now = true; await held; }
    return restRowsResponse(req, []);
  });
  return { release, asked: () => waitFor(() => expect(asked.now).toBe(true), WAIT_MS) };
}

describe('a promotion after the price changes', () => {
  it('is counted again on the new price, in the row and on the button', async () => {
    await open();
    await typeInto(document.querySelector<HTMLInputElement>('#book-promo')!, 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(getRequestButton().textContent).toContain('3,600 CUP'), WAIT_MS);

    // Another band began: "Solicitar" reads the price again and asks to confirm the new one.
    minFare = 2000;
    await press(getRequestButton());
    await waitFor(() => expect(getRequestButton().textContent).toContain('1,800 CUP'), WAIT_MS);
    expect(promoCalls()).toEqual([4000, 2000]);
    expect(posted()).toHaveLength(0);

    await press(getRequestButton());
    await waitFor(() => expect(posted()).toHaveLength(1), WAIT_MS);
    expect(posted()[0]).toMatchObject({ estimated_fare_cup: 2000, discount_amount_cup: 200 });
  });
});

describe('what changes while it is being asked for', () => {
  it.each([
    ['the payment', () => press(getButton(book('pay_tricicoin_aria')))],
    ['the vehicle', () => press(pick(/Moto/))],
  ])('%s: nothing is booked, and it asks to confirm again', async (_, change) => {
    balance = 50_000;
    await open();
    const price = holdThePrice();
    await press(getRequestButton());
    await price.asked();
    await change();
    price.release();
    await waitFor(() => expect(screenText()).toContain(book('choice_changed')), WAIT_MS);
    expect(posted()).toHaveLength(0);
    expect(isDisabled(getRequestButton())).toBe(false);
  });
});

it('a scheduled ride is booked once, however long the next page takes', async () => {
  flags = ['scheduled_rides_enabled'];
  await open();
  await press([...document.querySelectorAll('label')].find((l) => l.textContent?.includes('Programar viaje'))!.querySelector('input')!);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
  await press(getRequestButton());
  await waitFor(() => expect(navigation.router.push).toHaveBeenCalledWith('/rides'), WAIT_MS);
  expect(isDisabled(getRequestButton())).toBe(true);
  getRequestButton().click();
  expect(posted()).toHaveLength(1);
});

it('says who pays the cash when the balance does not cover a ride for someone else', async () => {
  config = { guest_rides_enabled: true };
  await open();
  await press(await waitFor(() => getButton(tr('guest_ride.guest', { ns: 'web' })), WAIT_MS));
  await press(getButton(book('pay_tricicoin_aria')));
  await waitFor(() => expect(screenText()).toContain(book('wallet_short_msg')), WAIT_MS);
  expect(screenText()).toContain(tr('guest_ride.short_cash', { ns: 'web' }));
});
