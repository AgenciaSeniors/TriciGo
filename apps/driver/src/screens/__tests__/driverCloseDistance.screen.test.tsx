// TG-397: observe the request only. No server-side validation or charge runs here.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { flush, getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, emptyRestResponse } from '@tricigo/screen-test/fakeSupabase';
import { __forgetPendingRideCloses } from '@/services/pendingRideClose';

vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@tricigo/utils', async (original) => ({ ...await original<typeof import('@tricigo/utils')>(), fetchNavigationRoute: vi.fn(async () => null) }));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return {
    ...actual,
    rideService: {
      ...actual.rideService,
      subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })),
      subscribeToWaypoints: vi.fn(() => ({ unsubscribe: vi.fn() })),
    },
  };
});

import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useLocationStore } from '@/stores/location.store';
import { __resetPendingTripStep } from '@/services/pendingTripStep';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';

const DRIVER = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const RIDE = '33333333-3333-4333-8333-333333333333';
const row = (status: Ride['status'], estimate: number): Ride => ({
  id: RIDE, driver_id: DRIVER, customer_id: '44444444-4444-4444-8444-444444444444', status, version: 1,
  service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_address: 'Pickup', dropoff_address: 'Destination',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
  estimated_distance_m: estimate, estimated_duration_s: 600, estimated_fare_cup: 2600,
  pickup_at: status === 'arrived_at_destination' ? new Date(Date.now() - 600_000).toISOString() : null,
  accepted_at: new Date(Date.now() - 720_000).toISOString(), created_at: new Date(Date.now() - 900_000).toISOString(),
} as Ride);

beforeEach(async () => {
  __forgetPendingRideCloses();
  vi.useFakeTimers();
  await __resetPendingTripStep();
  __resetStatusTransitionBuffer();
  __resetVersionedRpcs();
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
  useLocationStore.setState({ latitude: 23.1352, longitude: -82.3597, heading: null });
});

async function submit(estimate: number, distance: number, pointCount: number, recover = false) {
  const backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  const trip = row(recover ? 'arrived_at_pickup' : 'arrived_at_destination', estimate);
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', req => restRowsResponse(req, [trip]));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () =>
    json([{ distance_m: distance, point_count: pointCount }]));
  // Hold the reply at the HTTP boundary. A synthetic success would imply
  // that the database accepted the distance, which the screen cannot prove.
  for (const rpc of ['complete_ride_and_pay', 'driver_finish_ride']) {
    backend.onPath('/rest/v1/rpc/' + rpc, () => new Promise<Response>(() => {}));
  }
  useDriverRideStore.getState().setActiveTrip(trip);
  useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
  await renderScreen(DriverTripView);
  if (recover) await press(getButton('Ya terminé el viaje'));
  await press(getButton(recover ? 'Sí, terminar y cobrar' : 'Finalizar viaje'));
  await flush();
  const requests = backend.requests;
  const closes = requests.filter(req => /rpc\/(complete_ride_and_pay|driver_finish_ride)/.test(req.path));
  expect(closes).toHaveLength(1);
  expect(closes[0]?.path).toContain(recover ? 'rpc/driver_finish_ride' : 'rpc/complete_ride_and_pay');
  expect(requests.filter(req => req.path.endsWith('/calculate_ride_distance'))).toHaveLength(recover ? 0 : 1);
  expect(closes[0]?.body).toMatchObject({ p_ride_id: RIDE });
  return closes[0]?.body;
}

describe('driver finish distance at the HTTP boundary (TG-397)', () => {
  it.each([
    // estimate, GPS metres, points, reported metres
    [2_500, 2_800, 10, 2_800],
    [2_500, 3_750, 6, 3_750],
    [2_500, 3_751, 6, 2_500],
    [2_500, 0, 1, 2_500],
    [2_500, 500, 2, 500],
    [199_999, 0, 0, 199_999],
    [200_000, 0, 0, 200_000],
    [200_000, 100_000, 500, 100_000],
    [200_000, 100_001, 500, 200_000],
    [200_001, 100_000, 500, 100_000],
    [208_000, 99_999, 500, 99_999],
  ])('estimate %i, GPS %i, %i points reports %i m', async (estimate, distance, points, reported) => {
    const body = await submit(estimate, distance, points);
    expect(body).toMatchObject({ p_actual_distance_m: reported });
  });

  it('sends no distance from the recovery button', async () => {
    const body = await submit(200_001, 0, 0, true);
    expect(body).not.toHaveProperty('p_actual_distance_m');
  });
});
