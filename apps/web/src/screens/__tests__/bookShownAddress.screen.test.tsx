// ============================================================
// TG-105, cross-review of the reduced scope (R1): /book kept a place without an
// address as its coordinate, which is right for the server, and showed it once
// the street lookup answered without a street ("20.35000, -74.50000" in the
// box). What the rider reads goes through `useShownAddress`, whatever the text
// comes from: a recent, a saved place, a suggestion, the last ride, the draft
// the track page leaves, or the answer of the lookup itself.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));
/** The addresses /book gives its map, which prints nothing here. */
const map = vi.hoisted(() => ({ props: {} as Record<string, unknown> }));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/book',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => (props: Record<string, unknown>) => { if ('pickupAddress' in props) map.props = props; return null; } }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b02', phone: '+5355550198' };
vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

const TRICICLO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const ORIGIN = '¿Dónde te recogemos?';
const DESTINATION = '¿A dónde vas?';
/** A coordinate or a Plus code, as a person would see it. */
const RAW = /-?\d{1,2}\.\d{3,}\s*,|[23456789CFGHJMPQRVWX]{4}\+[23456789CFGHJMPQRVWX]{2,}/;

let backend: FakeSupabase;
let plainFetch: typeof fetch;
let lookups: string[];
let point = 0;

/** A point no other test uses: the street lookup is cached by point. */
const newPoint = () => { point += 1; return { latitude: 20.3 + point / 100, longitude: -74.5 }; };
const coordinate = (p: { latitude: number; longitude: number }) => `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}`;

/** The lookup finds no street: only the town (`locality`), or only a place next to the point (`poi_only`). */
function lookupWithoutStreet(answer: 'locality' | 'poi_only') {
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json(answer === 'poi_only' ? [{ id: 1, name: 'Faro Viejo', category: 'landmark', distance_m: 4 }] : []));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://nominatim.openstreetmap.org/reverse')) return plainFetch(input, init);
    return new Response(JSON.stringify({ address: answer === 'locality' ? { suburb: 'Baracoa', state: 'Guantánamo' } : {} }), { status: 200 });
  }) as typeof fetch;
}

/** Everything the rider can read: the text, the boxes and what the map gets. */
const everythingShown = () => [
  screenText(),
  ...[...document.querySelectorAll('input')].map((i) => i.value),
  String(map.props.pickupAddress ?? ''),
  String(map.props.dropoffAddress ?? ''),
].join('\n');

/** The street lookup of a point ended: its last step asks for the nearest street. */
async function lookupEnded(p: { latitude: number }) {
  await waitFor(() => expect(lookups).toContain(p.latitude.toFixed(5)), 12000);
  await flush();
  await new Promise((r) => setTimeout(r, 50));
  await flush();
}

const sent = () => backend.requests
  .filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))
  .map((r) => r.body as { pickup_address: string; dropoff_address: string });

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/book');
  map.props = {};
  lookups = [];
  plainFetch = globalThis.fetch;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_main_street', (req) => {
    lookups.push((req.body as { p_lat: number }).p_lat.toFixed(5));
    return json([]);
  });
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []));
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '5d1f3c2a-8b4e-4a6f-9c0d-1e2f3a4b5c6e', status: 'searching', created_at: new Date().toISOString() }, { status: 201 });
  });
  await backend.signIn(RIDER);
});

afterEach(() => {
  globalThis.fetch = plainFetch;
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
  localStorage.clear();
});

describe('web /book never shows a coordinate after the street lookup (TG-105, R1)', () => {
  for (const answer of ['locality', 'poi_only'] as const) {
    for (const [box, side] of [[ORIGIN, 'pickup'], [DESTINATION, 'dropoff']] as const) {
      it(`${side}: a recent kept as a coordinate, and the lookup answers ${answer}`, async () => {
        lookupWithoutStreet(answer);
        const at = newPoint();
        localStorage.setItem('tricigo_recent_addresses', JSON.stringify([{ address: coordinate(at), place_name: coordinate(at), ...at }]));
        await renderScreen(BookPage);
        getField(box).focus();
        await flush();
        await press(await waitFor(() => getByText('Punto en el mapa')));
        await lookupEnded(at);
        expect((getField(box) as HTMLInputElement).value).toBe('Punto en el mapa');
        expect(everythingShown()).not.toMatch(RAW);
      }, 30000);
    }
  }
});

describe('web /book, the same from every source of a destination (TG-105, R1)', () => {
  const SOURCES: Array<[string, (text: string, at: { latitude: number; longitude: number }) => void, ((shown: string) => Promise<void>) | null]> = [
    ['a saved place', (text, at) => backend.onPath('/rest/v1/customer_profiles', (req) => restRowsResponse(req, [{ id: 'c1', user_id: RIDER.id, saved_locations: [{ label: 'La finca', address: text, ...at }] }])),
      async () => { getField(DESTINATION).focus(); await flush(); await press(await waitFor(() => getByText('La finca'))); }],
    ['a suggestion', (text, at) => backend.onPath('/rest/v1/rpc/get_destination_suggestions', () => json([{ address: text, ...at, score: 1, reason: 'frequent' }])),
      async (shown) => { await waitFor(() => expect(backend.requests.some((r) => r.path.includes('get_destination_suggestions'))).toBe(true)); getField(DESTINATION).focus(); await flush(); await press(await waitFor(() => getByText(shown))); }],
    ['the last ride', (text, at) => backend.onPath('/rest/v1/rides', (req) => (req.method === 'GET' && req.path.includes('completed')
      ? json([{ id: 'r1', status: 'completed', customer_id: RIDER.id, created_at: '2026-12-01T12:00:00Z', pickup_address: 'Parque Central', dropoff_address: text, pickup_lat: 20.3, pickup_lng: -74.5, dropoff_lat: at.latitude, dropoff_lng: at.longitude }])
      : emptyRestResponse(req))),
      async (shown) => { await press(await waitFor(() => getByText(shown), 8000)); }],
    // "Cambiar a Moto" on the track page opens /book with the ride's own texts.
    ['the draft of the track page', (text, at) => sessionStorage.setItem('tricigo_book_draft', JSON.stringify({ owner: RIDER.id, dropoff: { label: text, address: text, ...at } })), null],
  ];
  for (const [source, put, pick] of SOURCES) {
    for (const [kind, write, shown] of [
      ['a coordinate', coordinate, 'Punto en el mapa'],
      ['a Plus code', () => '4JG2+X45, Baracoa, Cuba', 'Cerca de Baracoa'],
    ] as const) {
      it(`${source} kept as ${kind}`, async () => {
        lookupWithoutStreet('locality');
        const at = newPoint();
        put(write(at), at);
        await renderScreen(BookPage);
        await pick?.(shown);
        await lookupEnded(at);
        expect((getField(DESTINATION) as HTMLInputElement).value).toBe(shown);
        expect(everythingShown()).not.toMatch(RAW);
      }, 30000);
    }
  }

  it('the server still gets the coordinate, which it turns into the corner (00546)', async () => {
    lookupWithoutStreet('locality');
    const from = newPoint();
    const to = newPoint();
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: coordinate(from), address: coordinate(from), ...from },
      dropoff: { label: coordinate(to), address: coordinate(to), ...to },
    }));
    await renderScreen(BookPage);
    await lookupEnded(from);
    await lookupEnded(to);
    const request = await waitFor(() => {
      const button = getRequestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, 8000);
    expect(everythingShown()).not.toMatch(RAW);
    await press(request);
    await waitFor(() => expect(sent()).toHaveLength(1), 8000);
    expect(sent()[0]).toMatchObject({ pickup_address: coordinate(from), dropoff_address: coordinate(to) });
  }, 40000);

  it('a Plus code in the draft of the track page is never sent', async () => {
    lookupWithoutStreet('locality');
    const from = newPoint();
    const to = newPoint();
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'Parque Independencia', address: 'Parque Independencia, Baracoa', ...from },
      dropoff: { label: '4JG2+X45, Baracoa, Cuba', address: '4JG2+X45, Baracoa, Cuba', ...to },
    }));
    await renderScreen(BookPage);
    await lookupEnded(to);
    await press(await waitFor(() => {
      const button = getRequestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, 8000));
    await waitFor(() => expect(sent()).toHaveLength(1), 8000);
    expect(sent()[0]).toMatchObject({ pickup_address: 'Parque Independencia, Baracoa', dropoff_address: 'Cerca de Baracoa' });
  }, 40000);
});
