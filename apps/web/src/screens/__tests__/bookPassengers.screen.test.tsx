// ============================================================
// /book asks how many people travel on every passenger ride (TG-478), like the
// app: the driver sees the number, and a vehicle where they do not fit cannot be
// requested. A shared triciclo uses the same number; a delivery asks nothing.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { tr } from '@tricigo/screen-test/i18n';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

// The whole /book page, over several requests: slow on a busy machine.
vi.setConfig({ testTimeout: 30_000 });
const WAIT_MS = 10_000;
const RIDE_ID = '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d';
const SERVICES = { moto_standard: 'Moto', triciclo_basico: 'Triciclo', auto_standard: 'Auto', auto_confort: 'Confort' };

let backend: FakeSupabase;

beforeEach(async () => {
  router.push.mockReset();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json(['moto', 'triciclo', 'auto', 'confort'].map((vehicle_type) => ({
    vehicle_type, max_weight_kg: 300, max_length_cm: 200, max_width_cm: 150, max_height_cm: 150, accepted_categories: ['paquete_pequeno'], available_count: 5,
  }))));
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) =>
    json({ ...(req.body as { p_ride: object }).p_ride, id: RIDE_ID, created_at: new Date().toISOString() }));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, Object.entries(SERVICES)
    .filter(([slug]) => req.path.includes(`slug=eq.${slug}`))
    .map(([slug, name_es]) => ({
      id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug, name_es, is_active: true, base_fare_cup: 200, per_km_rate_cup: 90,
      per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 4,
    }))));
  backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST'
    ? json({ ...(req.body as object), id: RIDE_ID, status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
    : emptyRestResponse(req)));
  await backend.signIn(RIDER);
});

afterEach(async () => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  await act(async () => { await i18n.changeLanguage('es'); });
});

const more = () => getButton(tr('book.passengers_more_aria', { ns: 'web' }));
const fewer = () => getButton(tr('book.passengers_fewer_aria', { ns: 'web' }));
const count = () => document.querySelector('[aria-labelledby="passenger-stepper-label"] output')?.textContent;
const text = (key: string) => tr(`ride.${key}`, { ns: 'rider' });
const ridesPosted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));

/** /book with a priced trip and that vehicle chosen. */
async function openBook(service: string) {
  window.history.replaceState({}, '', `/book?service=${service}`);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
  }));
  await renderScreen(BookPage);
  await waitFor(() => expect(isDisabled(getRequestButton())).toBe(false), WAIT_MS);
}

async function add(people: number) {
  for (let i = 0; i < people; i++) await press(more());
}

describe('/book, how many people travel', () => {
  it.each([
    { service: 'moto_standard', extra: 0 },
    { service: 'triciclo_basico', extra: 2 },
    { service: 'triciclo_basico', extra: 5 },
    { service: 'auto_standard', extra: 3 },
  ])('$service with $extra more: the ride keeps the number', async ({ service, extra }) => {
    await openBook(service);
    expect(count()).toBe('1');
    await add(extra);
    expect(count()).toBe(String(extra + 1));
    await press(getRequestButton());
    await waitFor(() => expect(ridesPosted()).toHaveLength(1), WAIT_MS);
    expect(ridesPosted()[0]!.body).toMatchObject({ service_type: service, passenger_count: extra + 1, shared_ride: false });
  });

  it.each([
    { service: 'moto_standard', extra: 1, reason: 'no_room_moto' },
    { service: 'auto_standard', extra: 4, reason: 'no_room_auto' },
    { service: 'auto_confort', extra: 5, reason: 'no_room_auto' },
  ])('$service with $extra more: it says why and requests nothing', async ({ service, extra, reason }) => {
    await openBook(service);
    await add(extra);
    // The button is off, with the reason next to it.
    expect(isDisabled(getRequestButton())).toBe(true);
    expect(getRequestButton().textContent).toBe(text('no_room_cta'));
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(text(reason));
    await press(getRequestButton());
    expect(ridesPosted()).toHaveLength(0);

    // One person less for each who does not fit, and it can be requested again.
    while (getRequestButton().textContent === text('no_room_cta')) await press(fewer());
    expect(isDisabled(getRequestButton())).toBe(false);
    expect(screenText()).not.toContain(text(reason));
  });

  it('each card says whether everyone fits, before choosing it', async () => {
    await openBook('auto_standard');
    // The vehicle cards, by their name.
    const says = (name: string) => [...document.querySelectorAll('button')]
      .find((b) => b.textContent?.startsWith(name))!.textContent!.includes(text('no_room_cta'));
    expect(['Triciclo', 'Moto', 'Auto', 'Confort'].map(says)).toEqual([false, false, false, false]);
    await add(1);
    expect(['Triciclo', 'Moto', 'Auto', 'Confort'].map(says)).toEqual([false, true, false, false]);
    await add(2);
    expect(['Triciclo', 'Moto', 'Auto', 'Confort'].map(says)).toEqual([false, true, false, false]);
    expect(isDisabled(getRequestButton())).toBe(false);
    await add(1);
    expect(['Triciclo', 'Moto', 'Auto', 'Confort'].map(says)).toEqual([false, true, true, true]);
  });

  it('goes from 1 to 6', async () => {
    await openBook('auto_standard');
    expect(isDisabled(fewer())).toBe(true);
    await add(5);
    expect(count()).toBe('6');
    expect(isDisabled(more())).toBe(true);
  });

  it('a shared triciclo asks once: its seats are the passengers', async () => {
    await openBook('triciclo_basico');
    await add(1);
    await press(getButton(/Compartir viaje/));
    expect(document.querySelectorAll('output')).toHaveLength(1);
    await press(getRequestButton());
    await waitFor(() => expect(ridesPosted()).toHaveLength(1), WAIT_MS);
    expect(ridesPosted()[0]!.body).toMatchObject({ shared_ride: true, shared_ride_seats_occupied: 2, passenger_count: 2 });
  });

  it('more people than a shared trip takes: it is not offered, and one turned on goes off', async () => {
    await openBook('triciclo_basico');
    await press(getButton(/Compartir viaje/));
    await waitFor(() => expect(getButton(/Compartir viaje/).textContent).toContain('Ahorras'), WAIT_MS);
    await add(4);
    expect(queryAllButtons(/Compartir viaje/)).toHaveLength(0);
    expect(count()).toBe('5');
    await press(fewer());
    await press(fewer());
    expect(getButton(/Compartir viaje/).getAttribute('aria-pressed')).toBe('false');
    await add(3);
    await press(getRequestButton());
    await waitFor(() => expect(ridesPosted()).toHaveLength(1), WAIT_MS);
    expect(ridesPosted()[0]!.body).toMatchObject({ shared_ride: false, shared_ride_seats_occupied: null, passenger_count: 6 });
  });

  it('with the shared trip set to 8 seats in the panel, it still stops at 6 and can be requested', async () => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
      { key: 'shared_ride_seats', value: 8 }, { key: 'shared_ride_discount_per_seat_pct', value: 7 },
    ].filter((row) => req.path.includes(row.key))));
    await openBook('triciclo_basico');
    await press(getButton(/Compartir viaje/));
    await add(5);
    expect(count()).toBe('6');
    expect(isDisabled(more())).toBe(true);
    // Six of the eight seats of the panel: it is still offered, with the two that are left.
    expect(getButton(/Compartir viaje/).textContent).toContain('2 asientos libres');
    await press(getRequestButton());
    await waitFor(() => expect(ridesPosted()).toHaveLength(1), WAIT_MS);
    expect(ridesPosted()[0]!.body).toMatchObject({ shared_ride: true, shared_ride_seats_occupied: 6, passenger_count: 6 });
  });

  it('before the trip is set there is nothing to request, so it does not ask for another vehicle', async () => {
    window.history.replaceState({}, '', '/book');
    await renderScreen(BookPage);
    await add(3);
    expect(count()).toBe('4');
    expect(isDisabled(getRequestButton())).toBe(true);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  it('a delivery asks nothing and sends no passengers', async () => {
    await openBook('mensajeria');
    expect(count()).toBeUndefined();
    expect(screenText()).not.toContain(text('no_room_cta'));
    await typeInto(getField('¿Qué envías?'), 'Una caja de zapatos');
    await typeInto(getField('Nombre completo'), 'Ana Pérez');
    await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '52223344');
    await press(getRequestButton());
    const calls = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    await waitFor(() => expect(calls()).toHaveLength(1), WAIT_MS);
    expect((calls()[0]!.body as { p_ride: object }).p_ride).not.toHaveProperty('passenger_count');
  });

  it.each([
    { lng: 'en', label: 'Passengers', reason: 'A motorcycle takes 1 person. Choose another vehicle.' },
    { lng: 'pt', label: 'Passageiros', reason: 'Na moto cabe 1 pessoa. Escolha outro veículo.' },
  ])('asks and answers in $lng', async ({ lng, label, reason }) => {
    await openBook('moto_standard');
    await add(1);
    await act(async () => { await i18n.changeLanguage(lng); });
    expect(document.getElementById('passenger-stepper-label')?.textContent).toBe(label);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(reason);
  });
});
