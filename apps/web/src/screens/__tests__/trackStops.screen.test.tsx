// ============================================================
// The web's /track/[id] with a stop on the trip (TG-71). The server answers a
// stop's coordinates on their own and the page read them from `location`, so a
// trip with a stop broke the page while drawing the map.
// ============================================================

import type { ReactNode } from 'react';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useParams: () => ({ id: '33333333-3333-4333-8333-333333333333' }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/track/33333333-3333-4333-8333-333333333333',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is a canvas the test cannot see; every dynamic() import is a stub.
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<object>()),
  fetchRoute: async () => ({ coordinates: [], distance_m: 2000, duration_s: 540 }),
}));
vi.mock('@/components/AddressAutocomplete', () => ({
  AddressAutocomplete: ({ onSelect }: { onSelect: (stop: { address: string; latitude: number; longitude: number }) => void }) => (
    <button type="button" onClick={() => onSelect({ address: 'Parque Trillo', latitude: 23.1267, longitude: -82.3697 })}>Choose stop</button>
  ),
}));

import TrackRidePage from '@/app/track/[id]/page';

const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER_ID,
  driver_id: null,
  status: 'in_progress',
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'Capitolio, Centro Habana',
  dropoff_address: 'Hotel Nacional, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1437,
  dropoff_lng: -82.3816,
  estimated_fare_cup: 1250,
  estimated_distance_m: 2600,
  estimated_duration_s: 600,
  created_at: '2026-12-10T12:00:00Z',
  is_scheduled: false,
  scheduled_at: null,
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

it.each(['button', 'Escape'])('cancels a pending retry with %s and ignores its late quote', async (dismissal) => {
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ message: 'Unavailable' }, { status: 503 }));
  await renderScreen(TrackRidePage);
  await press(await waitFor(() => getButton('Agregar parada')));
  await press(getButton('Choose stop'));
  await waitFor(() => getButton('Reintentar'));
  let answer!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { answer = resolve; });
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => pending);
  await press(getButton('Reintentar'));
  await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('estimate_waypoint_surcharge_preview'))).toHaveLength(2));
  expect(isDisabled(getButton('Confirmar parada'))).toBe(true);
  expect(isDisabled(getButton('Cancelar'))).toBe(false);
  if (dismissal === 'button') await press(getButton('Cancelar'));
  else await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => { answer(json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1550 })); });
  await flush();
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'))).toHaveLength(0);
});

it('blocks Cancel and Escape while saving the stop', async () => {
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1550 }));
  let answer!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { answer = resolve; });
  backend.onPath('/rest/v1/ride_waypoints', (req) => (req.method === 'POST' ? pending : emptyRestResponse(req)));
  await renderScreen(TrackRidePage);
  await press(await waitFor(() => getButton('Agregar parada')));
  await press(getButton('Choose stop'));
  await press(await waitFor(() => getButton('Confirmar parada')));
  await waitFor(() => expect(isDisabled(getButton('Cancelar'))).toBe(true));
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  await act(async () => { answer(json({ message: 'Unavailable' }, { status: 503 })); });
  await waitFor(() => expect(isDisabled(getButton('Cancelar'))).toBe(false));
});

describe('web /track/[id] during a trip with a stop', () => {
  it('lists the stop and keeps the page', async () => {
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () =>
      json([{
        id: 'wp-1', ride_id: RIDE_ID, address: 'Cementerio de Colón', sort_order: 1,
        latitude: 23.1354, longitude: -82.3872, arrived_at: null, departed_at: null, created_at: '2026-12-10T12:05:00Z',
      }]),
    );
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(screenText()).toContain('Cementerio de Colón'), 5000);
    expect(screenText()).toContain('1/3');
    expect(screenText()).toContain('Hotel Nacional, Vedado');
  });
});
