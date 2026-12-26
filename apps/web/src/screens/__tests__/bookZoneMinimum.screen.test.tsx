// ============================================================
// Web /book with a zone minimum (00725, TG-36): a passenger Auto from the airport
// costs at least the minimum and the page names the zone. A delivery in the same
// Auto keeps the vehicle's price in the card, in the vehicle button, in the total
// and in what is sent: the server leaves deliveries out of the zone.
//
// The real page, services and estimate against a fake backend, without the map.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const h = vi.hoisted(() => ({ router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => h.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => ({ coordinates: [[22.9975, -82.4073], [23.1436, -82.3815]], distance_m: 18000, duration_s: 1500 }),
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

const WAIT = 15_000;
// 300 + 18 km x 120 + 25 min x 10, on the neutral route above.
const OWN = '2,710';
const NOTE = tr('fare_detail.zone', { ns: 'common', zone: 'Aeropuerto José Martí' });
const card = () => document.querySelector('.booking-estimate-card')!.textContent!;
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
    json([
      { service_type: 'auto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' },
      { service_type: 'auto_confort', min_fare_cup: 29400, zone_name: 'Aeropuerto José Martí' },
    ]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: '22222222-2222-4222-8222-222222222222', slug, is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
      per_minute_rate_cup: 10, min_fare_cup: 1450, max_passengers: 4,
    }] : []);
  });
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json(['moto', 'triciclo', 'auto', 'confort'].map((vehicle_type) => ({
    vehicle_type, max_weight_kg: 300, max_length_cm: 200, max_width_cm: 150, max_height_cm: 150,
    accepted_categories: ['documentos', 'paquete_pequeno'], available_count: 5,
  }))));
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
    const { p_ride } = req.body as { p_ride: Record<string, unknown> };
    return json({ ...p_ride, id: '33333333-3333-4333-8333-333333333333', status: 'searching', created_at: new Date().toISOString() });
  });
  await backend.signIn(RIDER);
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'Terminal 3', address: 'Aeropuerto José Martí', latitude: 22.9975, longitude: -82.4073 },
    dropoff: { label: 'Hotel Nacional', address: 'Calle O e/ 19 y 21', latitude: 23.1436, longitude: -82.3815 },
  }));
  localStorage.setItem('tricigo_payment_method', 'cash');
});

afterEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

it('an Auto from the airport pays the minimum and names the zone; a delivery in it does not', async () => {
  await renderScreen(BookPage);
  const auto = await waitFor(() => {
    const found = getButton(/^Auto.*24,500/);
    expect(isDisabled(getRequestButton())).toBe(false);
    return found;
  }, WAIT);
  await press(auto);
  expect(card()).toContain('24,500 CUP');
  expect(card()).toContain(NOTE);

  await press(getButton(/Según vehículo/));
  const vehicle = await waitFor(() => getButton(/^Auto ?2,710/));
  await press(vehicle);
  expect(getButton(/Según vehículo/).textContent).toContain(OWN);
  expect(card()).toContain(`${OWN} CUP`);
  expect(card()).not.toContain('24,500');
  expect(screenText()).not.toContain(NOTE);

  await typeInto(getField('¿Qué envías?'), 'Un sobre con papeles');
  await typeInto(getField('Nombre completo'), 'Ana Pérez');
  await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '55551234');
  await press(getRequestButton());
  const sent = await waitFor(() => {
    const call = backend.requests.find((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    if (!call) throw new Error('not requested yet');
    return (call.body as { p_ride: object }).p_ride;
  }, WAIT);
  expect(sent).toMatchObject({ service_type: 'auto_standard', ride_mode: 'cargo', estimated_fare_cup: 2710 });
}, 40_000);

const standard = { button: /^Auto.*24,500/, slug: 'auto_standard', price: '24,500', fare: 24500 };
const comfort = { button: /^Confort.*29,400/, slug: 'auto_confort', price: '29,400', fare: 29400 };

it.each([
  [standard, comfort],
  [comfort, standard],
])('submits the selected passenger minimum after switching vehicles (case %#)', async (first, selected) => {
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({
      ...(req.body as object), id: '33333333-3333-4333-8333-333333333333',
      status: 'searching', created_at: new Date().toISOString(),
    }, { status: 201 });
  });
  await renderScreen(BookPage);
  for (const vehicle of [first, selected]) {
    await press(await waitFor(() => getButton(vehicle.button), WAIT));
    await waitFor(() => {
      expect(card()).toContain(`${vehicle.price} CUP`);
      expect(card()).toContain(NOTE);
      expect(isDisabled(getRequestButton())).toBe(false);
    }, WAIT);
  }
  await press(getRequestButton());
  await waitFor(() => {
    const rides = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(rides).toHaveLength(1);
    expect(rides[0]!.body).toMatchObject({
      service_type: selected.slug, ride_mode: 'passenger', estimated_fare_cup: selected.fare,
    });
  }, WAIT);
}, 40_000);
