// ============================================================
// The stops of a ride in progress after a cut of the signal (TG-8). The channel does not repeat what
// it missed, so the list is read again when the signal is back.
// ============================================================
import { act, createElement } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { rideService, setOnlineStatus } from '@tricigo/api';

const router = vi.hoisted(() => ({ calls: [] as Array<Array<{ lat: number; lng: number }>> }));
vi.mock('@tricigo/utils', async (original) => {
  const answer = async (points: Array<{ lat: number; lng: number }>) => {
    router.calls.push(points);
    return { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 3000, duration_s: 600 };
  };
  return { ...(await original<typeof import('@tricigo/utils')>()), fetchRoute: (a: never, b: never) => answer([a, b]), fetchMultiStopRoute: answer };
});
const driver = vi.hoisted(() => ({ at: { latitude: 23.1353, longitude: -82.3598 } }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: driver.at, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => driver.at,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { waypointNumbers?: number[]; waypointStatuses?: string[]; routeCoordinates?: unknown[]; routeProgress?: number | null }) =>
    createElement('div', { 'data-testid': 'ride-map', 'data-stops': JSON.stringify([props.waypointNumbers, props.waypointStatuses]), 'data-route': JSON.stringify(props.routeCoordinates), 'data-progress': String(props.routeProgress) }),
}));
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';
import { WebActiveRideView } from '@/components/WebActiveRideView';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const RIDE_ID = '44444444-4444-4444-8444-444444444444';
const ride = {
  id: RIDE_ID, customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', service_type: 'triciclo_basico', status: 'in_progress', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3599 }, pickup_address: 'El Capitolio', dropoff_location: { latitude: 23.143, longitude: -82.393 }, dropoff_address: 'Línea y G',
  estimated_fare_cup: 2329, estimated_distance_m: 5500, estimated_duration_s: 1800, final_fare_cup: null, scheduled_at: null, is_scheduled: false,
  accepted_at: new Date().toISOString(), pickup_at: new Date().toISOString(), completed_at: null, canceled_at: null, share_token: null, created_at: new Date().toISOString(),
};
const PARQUE = { latitude: 23.1370, longitude: -82.3590 };
const row = (left: boolean) => ({ id: 'w1', ride_id: RIDE_ID, address: 'Parque Central', sort_order: 1, ...PARQUE, arrived_at: left ? ride.pickup_at : null, departed_at: left ? ride.pickup_at : null, created_at: ride.pickup_at });
let backend: FakeSupabase;
beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(() => backend.client.channel('test-stops'));
  router.calls.length = 0;
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const map = () => document.querySelector<HTMLElement>('[data-testid="ride-map"]')!;

async function open() {
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}

describe('the ride in progress', () => {
  it('the driver left the stop while there was no signal: it goes as soon as the signal is back', async () => {
    let left = false;
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([row(left)]));
    await open();
    await waitFor(() => expect(map().dataset.stops).toBe('[[1],["current"]]'), 5000);
    expect(JSON.parse(map().dataset.route!)).toHaveLength(3);
    vi.useFakeTimers();
    // The cut: the app is in the front all the time, and the channel does not repeat what it missed.
    await act(async () => { setOnlineStatus(false); });
    left = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(40_000); });
    expect(map().dataset.stops).toBe('[[1],["current"]]');
    await act(async () => { setOnlineStatus(true); });
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(map().dataset.stops).toBe('[[],[]]');
  }, 30_000);

  it('a list that could not be read is asked again until it answers', async () => {
    let down = true;
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => {
      if (down) throw new TypeError('Network request failed');
      return json([row(false)]);
    });
    vi.useFakeTimers();
    await open();
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(map().dataset.stops).toBe('[[],[]]');
    down = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(map().dataset.stops).toBe('[[1],["current"]]');
  }, 30_000);
});

describe('the ride in progress in the web build', () => {
  const phone = Platform.OS;
  beforeEach(() => { Object.assign(Platform, { OS: 'web' }); });
  afterEach(() => { Object.assign(Platform, { OS: phone }); });

  // Without it the way back from a stop by the same street was drawn as the way out, from the start.
  it('tells the map how much of the line is behind, as on the phone', async () => {
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([row(false)]));
    useRideStore.getState().setActiveRide(ride as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(WebActiveRideView, { onReset: () => undefined } as never);
    await waitFor(() => expect(map().dataset.stops).toBe('[[1],["current"]]'), 5000);
    await waitFor(() => expect(Number(map().dataset.progress)).toBeGreaterThanOrEqual(0), 5000);
  }, 30_000);
});
