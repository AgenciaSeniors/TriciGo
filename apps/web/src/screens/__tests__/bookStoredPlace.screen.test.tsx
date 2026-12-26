// ============================================================
// TG-105, cross-review round 5 (R2), on the web: a recent whose address was a
// Plus code, far from every preset and with no geocoder, up to the INSERT into
// rides. /book sends the address of the picked row as it comes, so the search
// box has to hand over text the server's backstop resolves
// (_ride_address_is_placeholder, 00546: "Cerca de …" or a coordinate), never
// the town that cleaning leaves.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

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

// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

const TRICICLO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const BARACOA = { latitude: 20.35, longitude: -74.5 };

let backend: FakeSupabase;

const sent = () => backend.requests
  .filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))
  .map((r) => (r.body as { dropoff_address: string }).dropoff_address);

beforeEach(async () => {
  localStorage.clear();
  window.history.replaceState({}, '', '/book');
  sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
    pickup: { label: 'Parque Central', address: 'Parque Independencia, Baracoa', latitude: 20.347, longitude: -74.496 },
  }));
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6d', status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  localStorage.clear();
});

describe('web /book with a stored Plus code far from every preset (TG-105)', () => {
  for (const [stored, shown, expected] of [
    ['4JG2+X45, Baracoa, Cuba', 'Cerca de Baracoa', 'Cerca de Baracoa'],
    ['4JG2+X45', 'Punto en el mapa', '20.35000, -74.50000'],
  ] as const) {
    it(`"${stored}" is booked as "${expected}"`, async () => {
      localStorage.setItem('tricigo_recent_addresses', JSON.stringify([{ address: stored, place_name: stored, ...BARACOA }]));
      await renderScreen(BookPage);
      getField('¿A dónde vas?').focus();
      await flush();
      await waitFor(() => getByText(shown));
      expect(screenText()).not.toContain('4JG2+X45');
      await press(getByText(shown));
      const request = await waitFor(() => {
        const button = getRequestButton();
        expect(isDisabled(button)).toBe(false);
        return button;
      }, 8000);
      await press(request);
      await waitFor(() => expect(sent()).toHaveLength(1), 8000);
      expect(sent()[0]).toBe(expected);
      expect(JSON.stringify(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides') && r.method === 'POST'))).not.toContain('+X45');
    }, 30000);
  }
});

// Cross-review round 6: the street line of the point took the place of the
// picked address in the box.
describe('web /book keeps the picked house in the box (TG-105)', () => {
  it('"212 Cafe" on Obispo 55 is shown with its house and its block', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([{ main_street: 'Obispo', cross_streets: ['Cuba', 'San Ignacio'], municipality: 'La Habana Vieja' }]));
    localStorage.setItem('tricigo_recent_addresses', JSON.stringify([{ address: 'Calle Obispo #55, La Habana', place_name: '212 Cafe', latitude: 23.1395, longitude: -82.351 }]));
    await renderScreen(BookPage);
    getField('¿A dónde vas?').focus();
    await flush();
    await press(await waitFor(() => getByText('212 Cafe')));
    // TG-126 (plan step 3): the field keeps the name picked, with its house and block.
    await waitFor(() => expect((getField('¿A dónde vas?') as HTMLInputElement).value)
      .toBe('212 Cafe, Calle Obispo #55, Obispo e/ Cuba y San Ignacio, La Habana Vieja, La Habana'), 8000);
    expect(screenText()).toContain('212 Cafe');
  }, 30000);
});
