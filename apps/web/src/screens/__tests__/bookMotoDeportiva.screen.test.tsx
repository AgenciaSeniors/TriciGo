// ============================================================
// Web /book: a chosen Moto Deportiva that stops being available (TG-100).
//
// The page used to pick Moto by itself, at another price, with its button
// ready. Now it stays chosen, says why and cannot be requested until it is
// back (Eduardo, 2026-12-25). The same rule as the app's sheet
// (bookingSheetTg106.screen.test.tsx) and its web home (webHomeRouteEstimates).
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// Mapbox GL needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { refreshMotoDeportivaStatus } from '@/hooks/useMotoDeportivaStatus';
import { getRequestButton } from './requestButton';

const MIN_FARE: Record<string, number> = { triciclo_basico: 1250, moto_standard: 580, moto_deportiva: 380 };
const DRAFT = {
  owner: RIDER.id,
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

let backend: FakeSupabase;
type Req = Parameters<typeof restRowsResponse>[0];
/** The configuration of a vehicle, as the server has it. */
function answerConfig(req: Req) {
  const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
  const min = MIN_FARE[slug];
  return restRowsResponse(req, min
    ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min, max_passengers: 4 }]
    : []);
}
let configs: (req: Req) => Promise<Response>;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
  window.history.replaceState(null, '', '/book');
  configs = async (req) => answerConfig(req);
  backend.onPath('/rest/v1/service_type_configs', (req) => configs(req));
  // The Moto Deportiva has no price without its band (00856).
  backend.onPath('/rest/v1/pricing_rules', (req) => (req.path.includes('moto_deportiva')
    ? json([{ id: 'band', service_type: 'moto_deportiva', base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: MIN_FARE.moto_deportiva }])
    : emptyRestResponse(req)));
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify(DRAFT));
  localStorage.setItem('tricigo_payment_method', 'cash');
  refreshMotoDeportivaStatus({ status: 'available', waiting: false });
});

const card = (name: string) => getByText(name).closest('button') as HTMLButtonElement;
const chosen = (el: HTMLElement) => el.getAttribute('aria-pressed') === 'true';
const status = (value: string) => act(async () => { refreshMotoDeportivaStatus({ status: value, waiting: false } as never); });
describe('web /book: the chosen Moto Deportiva stops being available', () => {
  it.each([
    ['busy', 'moto_deportiva.busy'], ['offline', 'moto_deportiva.unavailable'], ['hidden', 'moto_deportiva.unavailable'],
  ])('%s: it stays chosen, says why, and comes back with its price', async (value, key) => {
    await renderScreen(BookPage);
    await waitFor(() => expect(card('Moto Deportiva').textContent).toContain('380'), 15000);
    await press(card('Moto Deportiva'));
    await waitFor(() => expect(!getRequestButton().disabled && getRequestButton().textContent!.includes('Moto Deportiva')).toBe(true));

    await status(value);
    const reason = tr(key, { ns: 'rider' });
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(card('Moto Deportiva').textContent).toContain(reason);
    expect(chosen(card('Moto')), 'Moto is not picked for the rider').toBe(false);
    expect(screenText()).toContain(`Moto Deportiva: ${reason}`);
    expect(getRequestButton().disabled).toBe(true);
    expect(getRequestButton().textContent).not.toMatch(/\d/);
    // Its price did arrive: nothing about the connection, nor a «Reintentar».
    expect(screenText()).not.toContain(tr('book.error_estimate', { ns: 'web' }));

    await status('available');
    await waitFor(() => expect(!getRequestButton().disabled && getRequestButton().textContent!.includes('380')).toBe(true), 5000);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toEqual([]);
  }, 45000);
});

// Codex, B1 of the second review of #1578: the whole payer block went with the price, and with it the
// only way back to paying it yourself.
describe('web /book: a company and the Moto Deportiva', () => {
  const COMPANY = {
    id: '22222222-2222-4222-8222-222222222222', name: 'Empresa Prueba', status: 'approved', monthly_budget_trc: 0,
    current_month_spent: 0, per_ride_cap_trc: 0, allowed_service_types: [], created_by: RIDER.id,
  };

  it('choosing the company locks it, and «Personal» brings it back with its price and the focus where it was', async () => {
    backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ corporate_accounts: COMPANY, corporate_account: COMPANY, role: 'employee', is_active: true }]));
    await renderScreen(BookPage);
    await waitFor(() => expect(card('Moto Deportiva').textContent).toContain('380'), 15000);
    await press(card('Moto Deportiva'));
    const company = await waitFor(() => getByText('Empresa Prueba').closest('button') as HTMLButtonElement);
    company.focus();
    await press(company);

    const blocked = tr('moto_deportiva.mode_blocked', { ns: 'rider' });
    expect(screenText()).toContain(`Moto Deportiva: ${blocked}`);
    expect(getRequestButton().disabled).toBe(true);
    expect(document.activeElement, 'the button pressed is still there').toBe(company);

    await press(getByText(tr('book.personal', { ns: 'web' })).closest('button') as HTMLElement);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    await waitFor(() => expect(!getRequestButton().disabled && getRequestButton().textContent!.includes('380')).toBe(true), 5000);
  }, 45000);
});

// Codex, B2 of the same review: it became available while the other prices were on their way, so nobody
// asked for its price, and the page blamed the connection.
describe('web /book: the Moto Deportiva comes back while the prices are on their way', () => {
  const asked = (slug: string) => backend.requests.filter((r) => r.path.startsWith('/rest/v1/service_type_configs') && r.path.includes(`slug=eq.${slug}`)).length;
  const connection = () => screenText().includes(tr('book.error_estimate', { ns: 'web' }));

  it('its price is asked for once, and it can be requested without choosing it again', async () => {
    window.history.replaceState(null, '', '/book?service=moto_deportiva');
    refreshMotoDeportivaStatus({ status: 'busy', waiting: false } as never);
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'busy', waiting: false }));
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    configs = async (req) => { await held; return answerConfig(req); };
    await renderScreen(BookPage);
    await waitFor(() => expect(asked('moto_standard')).toBeGreaterThan(0), 15000);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(asked('moto_deportiva')).toBe(0);

    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    await status('available');
    await act(async () => { release(); });
    await waitFor(() => expect(!getRequestButton().disabled && getRequestButton().textContent!.includes('380')).toBe(true), 8000);
    expect(connection()).toBe(false);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(asked('moto_deportiva')).toBe(1);
  }, 45000);

  it('a price that failed is not asked for over and over: it says so and waits for «Reintentar»', async () => {
    // It has its own price bands (00856): the price of a moto, which does arrive, is not its own.
    configs = async (req) => (req.path.includes('moto_deportiva') ? json({ code: 'XX000', message: 'boom' }, { status: 500 }) : answerConfig(req));
    await renderScreen(BookPage);
    await waitFor(() => expect(card('Triciclo').textContent).toContain('1,250'), 15000);
    await press(card('Moto Deportiva'));
    await waitFor(() => expect(connection()).toBe(true));
    const before = asked('moto_deportiva');
    await act(async () => { await new Promise((r) => setTimeout(r, 1500)); });
    expect(asked('moto_deportiva')).toBe(before);
  }, 45000);
});
