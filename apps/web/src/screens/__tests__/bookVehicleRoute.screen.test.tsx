// ============================================================
// Web /book, a trip across the bay in a vehicle that may not use the tunnel (TG-89): the price, the
// kilometres and the map are the way round and the page says why. An Auto keeps the car's route, and
// changing between vehicles never takes the line off the map.
//
// The real page, services and estimate against a fake backend; the router answers with real routes.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { routeFixture } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

const h = vi.hoisted(() => ({ roundIsDown: false, carReads: 0, aroundReads: 0, lines: [] as ([number, number][] | null)[], router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// BookingMap is the page's only next/dynamic with a route.
vi.mock('next/dynamic', () => ({
  default: () => (props: { routeCoords?: [number, number][] | null }) => {
    if ('routeCoords' in props) h.lines.push(props.routeCoords ?? null);
    return null;
  },
}));
vi.mock('@/components/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ placeholder, onSelect }: { placeholder?: string; onSelect: (result: { address: string; latitude: number; longitude: number }) => void }) => (
    <button type="button" aria-label={placeholder} onClick={() => onSelect({ address: 'El Morro', latitude: 23.15072, longitude: -82.35621 })}>Choose stop</button>
  ),
}));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => { h.carReads++; return routeFixture('habana-del-este', 'vedado', 'today'); },
  fetchMultiStopRoute: async () => { h.aroundReads++; return h.roundIsDown ? null : routeFixture('habana-del-este', 'vedado', 'allowed'); },
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import { resetVehicleRoutes } from '@tricigo/api';
import BookPage from '@/app/book/page';

const WAIT = 15_000;
const NOTE = tr('book.route_goes_around', { ns: 'web', place: 'Túnel de la bahía', distance: '17.8 km' });
const card = () => document.querySelector('.booking-estimate-card')!.textContent!;
const chosenCard = () => document.querySelector('.book-service[data-selected]')!;
let backend: FakeSupabase;

beforeEach(async () => {
  resetVehicleRoutes();
  h.roundIsDown = false;
  h.carReads = h.aroundReads = 0;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('vehicle_routes_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: '22222222-2222-4222-8222-222222222222', slug, is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
      per_minute_rate_cup: 10, min_fare_cup: 100, max_passengers: 4,
    }] : []);
  });
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'Camilo Cienfuegos', address: 'Habana del Este', latitude: 23.15941, longitude: -82.32786 },
    dropoff: { label: 'Coppelia', address: 'Calle 23 y L', latitude: 23.13933, longitude: -82.38238 },
  }));
  localStorage.setItem('tricigo_payment_method', 'cash');
});

it('keeps the selected vehicle and its stop-price error while another vehicle has a price, then retries', async () => {
  await renderScreen(BookPage);
  await press(await waitFor(() => getButton(/^Moto.*CUP/), WAIT));
  let unavailable = true;
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', (req) =>
    unavailable && (req.body as { p_service_type: string }).p_service_type === 'moto_standard'
      ? json({ message: 'Unavailable' }, { status: 503 }) : json(164));
  await press(getButton(/Agregar parada/));
  await press(getButton('Dirección de la parada'));
  const reason = tr('errors.stops_price_unavailable');
  await waitFor(() => expect(screenText()).toContain(reason), WAIT);
  expect(screenText()).not.toContain(tr('book.error_estimate', { ns: 'web' }));
  expect(isDisabled(getButton(/^Solicitar/))).toBe(true);
  await press(getButton(/^Auto.*CUP/));
  expect(screenText()).not.toContain(reason);
  expect(isDisabled(getButton(/^Solicitar/))).toBe(false);
  await press(getButton(/^Moto/));
  expect(screenText()).toContain(reason);
  unavailable = false;
  await press(getButton('Reintentar'));
  await waitFor(() => expect(isDisabled(getButton(/^Solicitar/))).toBe(false), WAIT);
  expect(screenText()).not.toContain(reason);
  expect(backend.requests.some((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toBe(false);
}, 40_000);

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

it('prices, draws and explains the way each vehicle can go', async () => {
  const goesRound = () => (h.lines.at(-1) ?? []).some(([lat]) => lat < 23.121);
  await renderScreen(BookPage);
  await press(await waitFor(() => getButton(/^Triciclo.*2,677/), WAIT));
  expect(card()).toContain('2,677 CUP');
  expect(chosenCard().textContent).toContain(NOTE);
  expect(chosenCard().contains(document.querySelector('[data-testid="vehicle-route-note"]'))).toBe(true);
  expect(document.querySelectorAll('[data-testid="vehicle-route-note"]')).toHaveLength(1);
  expect(card()).not.toContain(NOTE);
  await waitFor(() => expect(goesRound()).toBe(true));

  h.lines.length = 0;
  await press(getButton(/^Auto.*1,299/));
  expect(card()).toContain('1,299 CUP');
  expect(document.querySelector('[data-testid="vehicle-route-note"]')).toBeNull();
  await waitFor(() => expect(goesRound()).toBe(false));
  expect(h.lines.length).toBeGreaterThan(0);
  expect(h.lines).not.toContain(null);
}, 40_000);

it('a price without the way round keeps its line, although the map finds one later', async () => {
  h.roundIsDown = true;
  h.lines.length = 0;
  resetVehicleRoutes();
  await renderScreen(BookPage);
  await press(await waitFor(() => getButton(/^Triciclo.*1,299/), WAIT));
  h.roundIsDown = false;
  await press(getButton(/^Auto.*1,299/));
  await press(getButton(/^Triciclo.*1,299/));
  await new Promise((done) => { setTimeout(done, 300); });
  expect(chosenCard().textContent).toContain(tr('book.route_may_be_longer', { ns: 'web', place: 'Túnel de la bahía' }));
  await waitFor(() => expect((h.lines.at(-1) ?? []).length).toBeGreaterThan(10));
  expect(h.lines.at(-1)!.some(([lat]) => lat < 23.121)).toBe(false);
}, 40_000);

it('reads on opening with no trip, then shares the off answer without a detour request', async () => {
  sessionStorage.clear();
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('vehicle_routes_enabled') ? [{ value: false }] : []));
  const page = await renderScreen(BookPage);
  await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1));
  expect([h.carReads, h.aroundReads]).toEqual([0, 0]);
  await page.unmount();
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'Camilo Cienfuegos', address: 'Habana del Este', latitude: 23.15941, longitude: -82.32786 },
    dropoff: { label: 'Coppelia', address: 'Calle 23 y L', latitude: 23.13933, longitude: -82.38238 },
  }));
  await renderScreen(BookPage);
  await waitFor(() => getButton(/^Triciclo.*1,299/), WAIT);
  expect(h.aroundReads).toBe(0);
  expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1);
  expect(document.querySelector('[data-testid="vehicle-route-note"]')).toBeNull();
}, 40_000);
