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

const MIN_FARE: Record<string, number> = { triciclo_basico: 1250, moto_standard: 580, moto_deportiva: 380 };
const DRAFT = {
  pickup: { label: 'Capitolio', address: 'Prado e/ Dragones y San José', latitude: 23.1352, longitude: -82.3597 },
  dropoff: { label: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    const min = MIN_FARE[slug];
    return restRowsResponse(req, min
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min, max_passengers: 4 }]
      : []);
  });
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify(DRAFT));
  localStorage.setItem('tricigo_payment_method', 'cash');
  refreshMotoDeportivaStatus({ status: 'available', waiting: false });
});

const card = (name: string) => getByText(name).closest('button') as HTMLButtonElement;
const chosen = (el: HTMLElement) => el.style.border.startsWith('2px');
const status = (value: string) => act(async () => { refreshMotoDeportivaStatus({ status: value, waiting: false } as never); });
/** The button of the page and the one of the bar fixed at the bottom on a phone. */
const requestButtons = () => Array.from(document.querySelectorAll('button'))
  .filter((b) => /^Solicitar /.test(b.textContent ?? '')) as HTMLButtonElement[];

describe('web /book: the chosen Moto Deportiva stops being available', () => {
  it.each([
    ['busy', 'moto_deportiva.busy'], ['offline', 'moto_deportiva.unavailable'], ['hidden', 'moto_deportiva.unavailable'],
  ])('%s: it stays chosen, says why, and comes back with its price', async (value, key) => {
    await renderScreen(BookPage);
    await waitFor(() => expect(card('Moto Deportiva').textContent).toContain('380'), 15000);
    await press(card('Moto Deportiva'));
    await waitFor(() => expect(requestButtons().every((b) => !b.disabled && b.textContent!.includes('Moto Deportiva'))).toBe(true));

    await status(value);
    const reason = tr(key, { ns: 'rider' });
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(card('Moto Deportiva').textContent).toContain(reason);
    expect(chosen(card('Moto')), 'Moto is not picked for the rider').toBe(false);
    expect(screenText()).toContain(`Moto Deportiva: ${reason}`);
    expect(requestButtons().length).toBeGreaterThan(0);
    for (const b of requestButtons()) { expect(b.disabled).toBe(true); expect(b.textContent).not.toMatch(/\d/); }

    await status('available');
    await waitFor(() => expect(requestButtons().every((b) => !b.disabled && b.textContent!.includes('380'))).toBe(true), 5000);
    expect(chosen(card('Moto Deportiva'))).toBe(true);
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toEqual([]);
  }, 45000);
});
