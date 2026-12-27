// ============================================================
// The web's /track/[id] keeps the driver on the map at arrived_at_destination (TG-356 R2).
//
// Since 00794 get_driver_position answers the rider at arrived_at_destination too, but the page
// stopped asking and dropped the marker as soon as the driver marked "arrived", while the app
// kept it. Now the marker stays from in_progress through arrived_at_destination, and goes away
// only when the ride is completed.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const RIDER_ID = '11111111-1111-4111-8111-111111111111';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_PROFILE_ID = '44444444-4444-4444-8444-444444444444';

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

// The map is a canvas the test cannot see. The tracking map stub writes the driver marker it was
// given; every other dynamic() import draws nothing.
vi.mock('next/dynamic', () => ({
  default: () => (props: Record<string, unknown>) =>
    'pickupLat' in props ? (
      <i data-testid="tracking-map" data-driver={props.driverLat == null ? '' : `${props.driverLat},${props.driverLng}`} />
    ) : null,
}));

import TrackRidePage from '@/app/track/[id]/page';

let status = 'in_progress';
const RIDE = () => ({
  id: RIDE_ID,
  customer_id: RIDER_ID,
  driver_id: DRIVER_PROFILE_ID,
  status,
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
  final_fare_cup: status === 'completed' ? 1250 : null,
  estimated_distance_m: 2600,
  estimated_duration_s: 600,
  created_at: '2026-12-19T12:00:00Z',
  is_scheduled: false,
  scheduled_at: null,
});

let backend: FakeSupabase;
const marker = () => document.querySelector('[data-testid="tracking-map"]')?.getAttribute('data-driver') ?? '';
const positionCalls = () => backend.requests.filter((r) => r.path === '/rest/v1/rpc/get_driver_position_v2').length;

beforeEach(async () => {
  status = 'in_progress';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE()]));
  // As 00794 answers: the rider reads the position until the ride is completed.
  backend.onPath('/rest/v1/rpc/get_driver_position', () =>
    status === 'completed'
      ? json({ code: '42501', message: 'forbidden', details: null, hint: null }, { status: 403 })
      : json([{ latitude: 23.1436, longitude: -82.3815, heading: 0, speed: 0, recorded_at: new Date().toISOString() }]),
  );
  await backend.signIn({ id: RIDER_ID, phone: '+5350000001' });
});

describe('web /track/[id]: the driver marker at the destination', () => {
  it('stays from in_progress through arrived_at_destination and goes away when completed', async () => {
    await renderScreen(TrackRidePage);
    await waitFor(() => expect(marker()).toBe('23.1436,-82.3815'), 8000);

    status = 'arrived_at_destination';
    const askedBefore = positionCalls();
    // The page polls the ride every 3 s; then it keeps asking for the position.
    await waitFor(() => expect(positionCalls()).toBeGreaterThan(askedBefore + 3), 10000);
    expect(marker()).toBe('23.1436,-82.3815');

    status = 'completed';
    await waitFor(() => expect(marker()).toBe(''), 10000);
  }, 40_000);
});
