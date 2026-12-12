// ============================================================
// The web's /track/[id] with a stop on the trip (TG-71). The server answers a
// stop's coordinates on their own and the page read them from `location`, so a
// trip with a stop broke the page while drawing the map.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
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
