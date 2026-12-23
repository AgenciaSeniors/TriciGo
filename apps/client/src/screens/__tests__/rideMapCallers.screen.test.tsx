// ============================================================
// What the search and the ride's detail hand to the map (TG-8).
//
// Both forgot the stops: the line went straight from the pickup to the destination. And the map
// of the search did not know it was a search, so it was a still picture with two pins, without the
// vehicles the rider had just seen on the booking.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';

const map = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));
vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: Record<string, unknown>) => { map.props = props; return null; },
}));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));

/** The routing service: keeps what it was asked to go through. */
const routing = vi.hoisted(() => ({ asked: [] as Array<Array<{ lat: number; lng: number }>> }));
vi.mock('@tricigo/utils', async (original) => {
  const answer = async (points: Array<{ lat: number; lng: number }>) => {
    routing.asked.push(points);
    return { coordinates: points.map((p) => [p.lat, p.lng]), distance_m: 3000, duration_s: 600 };
  };
  return { ...(await original<typeof import('@tricigo/utils')>()), fetchRoute: (a: never, b: never) => answer([a, b]), fetchMultiStopRoute: answer };
});

import { useAuthStore } from '@/stores/auth.store';
import { layOut } from './mapStandIn';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';
import RideDetailScreen from '../../../app/ride/[id]';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null };
const PICKUP = { latitude: 23.1352, longitude: -82.3597 };
const DROPOFF = { latitude: 23.1428, longitude: -82.3829 };
const STOP = { latitude: 23.1385, longitude: -82.37 };
const RIDE = {
  id: '33333333-3333-4333-8333-333333333333', customer_id: RIDER.id, driver_id: null, service_type: 'moto_standard', status: 'searching',
  payment_method: 'cash', ride_mode: 'passenger', pickup_location: PICKUP, pickup_address: 'Prado e/ Dragones y San José',
  dropoff_location: DROPOFF, dropoff_address: 'Hotel Nacional', estimated_fare_cup: 1766, estimated_fare_trc: 1766, discount_amount_cup: 0,
  estimated_distance_m: 3200, estimated_duration_s: 720, final_fare_cup: null, scheduled_at: null, is_scheduled: false, accepted_at: null,
};
const VEHICLE = { driver_profile_id: 'v1', latitude: 23.136, longitude: -82.361, heading: 90, vehicle_type: 'moto' };

let backend: FakeSupabase;
beforeEach(async () => {
  map.props = null;
  routing.asked.length = 0;
  themeStore.setState({ resolvedScheme: 'light' });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/find_nearby_vehicles', () => json([VEHICLE]));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([{ id: 'w', address: 'Neptuno', sort_order: 1, ...STOP }]));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER as never);
});

const through = (p: { latitude: number; longitude: number }) =>
  expect.arrayContaining([{ lat: p.latitude, lng: p.longitude }]);

describe('while a driver is looked for', () => {
  it('the map knows it is a search, and has the stops, the line through them and the vehicles around', async () => {
    useRideStore.setState({ activeRide: { ...RIDE, created_at: new Date().toISOString() } as never, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitFor(() => {
      expect(map.props).toMatchObject({ rideStatus: 'searching', waypointLocations: [STOP] });
      expect(map.props!.nearbyVehicles).toHaveLength(1);
      expect(routing.asked.at(-1)).toEqual(through(STOP));
      expect(map.props!.routeCoordinates).toEqual([PICKUP, STOP, DROPOFF]);
    }, 5000);
  }, 30_000);

  it('a delivery by bicycle shows the bicycles', async () => {
    let asked: unknown;
    backend.onPath('/rest/v1/rpc/find_nearby_vehicles', (req) => { asked = (req.body as { p_vehicle_type?: string }).p_vehicle_type; return json([]); });
    useRideStore.setState({
      activeRide: { ...RIDE, service_type: 'bicicleta_envio', ride_mode: 'cargo', created_at: new Date().toISOString() } as never, flowStep: 'searching',
    });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(asked).toBe('bicicleta'), 5000);
  }, 30_000);
});

describe('the addresses over the booking map', () => {
  it.each(['light', 'dark'] as const)('the dot of the pickup can be seen on their white card (%s)', async (theme) => {
    themeStore.setState({ resolvedScheme: theme });
    const draft = useRideStore.getState().draft;
    useRideStore.setState({
      flowStep: 'selecting',
      draft: { ...draft, pickup: { address: 'Prado e/ Dragones y San José', location: PICKUP }, dropoff: { address: 'Hotel Nacional', location: DROPOFF } },
    });
    await renderScreen(HomeScreen);
    const dot = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-testid="address-pickup-dot"]');
      if (!found) throw new Error('the booking has no address card');
      return found;
    }, 5000);
    // The same disc as the pin under the card: it was green, a colour the brand does not have.
    expect(getComputedStyle(dot).backgroundColor).toBe('rgb(17, 17, 17)');
  }, 30_000);
});

describe('how to move a pin', () => {
  it('is said under the addresses, not behind them', async () => {
    const draft = useRideStore.getState().draft;
    useRideStore.setState({
      flowStep: 'selecting',
      draft: { ...draft, pickup: { address: 'Prado e/ Dragones y San José', location: PICKUP }, dropoff: { address: 'Hotel Nacional', location: DROPOFF } },
    });
    await renderScreen(HomeScreen);
    const hint = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-testid="drag-hint"]');
      if (!found) throw new Error('no hint');
      return found;
    }, 5000);
    const card = document.querySelector('[data-testid="address-bar"]');
    // Two addresses with their notes and "Agregar parada": 178 points, not 100.
    expect(await layOut(card, { width: 336, height: 178, x: 12, y: 36 })).toBe(true);
    expect(parseFloat(getComputedStyle(hint).top)).toBeGreaterThanOrEqual(36 + 178);
  }, 30_000);
});

describe('the detail of a ride', () => {
  it('has its stops on the map', async () => {
    const row = {
      ...RIDE, status: 'completed', driver_id: null, created_at: '2026-12-06T14:30:00Z', completed_at: '2026-12-06T14:55:00Z',
      pickup_lat: PICKUP.latitude, pickup_lng: PICKUP.longitude, dropoff_lat: DROPOFF.latitude, dropoff_lng: DROPOFF.longitude,
    };
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row]));
    setSearchParams({ id: RIDE.id });
    await renderScreen(RideDetailScreen);
    await act(async () => undefined);
    await waitFor(() => expect(map.props).toMatchObject({ waypointLocations: [STOP] }), 5000);
  }, 30_000);
});
