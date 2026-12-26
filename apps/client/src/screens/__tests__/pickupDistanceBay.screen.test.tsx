// TG-89: the driver of a tricycle is across the bay from the pickup and Mapbox does not answer. The
// minutes come from the way round, so the kilometres next to them do too. With the switch off the
// screen is the one of always: the straight line.
import { createElement } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { resetVehicleRoutes } from '@tricigo/api';
import { routeFixture, routePlace } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

const place = vi.hoisted(() => ({ driver: null as unknown }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => routeFixture('habana-vieja', 'morro', 'today'),
  // Through the head of the bay it is the way round; with the ride's own stop, a car's.
  fetchMultiStopRoute: async (points: { lat: number }[]) =>
    routeFixture('habana-vieja', 'morro', points.some((p) => p.lat < 23.121) ? 'allowed' : 'today'),
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => createElement('div') }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: place.driver, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => place.driver,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

const point = (id: string) => ({ latitude: routePlace(id).lat, longitude: routePlace(id).lng });
const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer' };
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'triciclo_basico', status: 'driver_en_route', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: point('morro'), pickup_address: 'El Morro', dropoff_location: point('regla'), dropoff_address: 'Regla',
  estimated_fare_cup: 1544, estimated_distance_m: 5000, estimated_duration_s: 600, accepted_at: new Date().toISOString(), created_at: new Date().toISOString(),
};
let switchOn = false;

beforeEach(async () => {
  resetVehicleRoutes();
  place.driver = point('habana-vieja');
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, switchOn && req.path.includes('vehicle_routes_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () =>
    json([{ id: 'wp-1', address: 'El faro', sort_order: 1, arrived_at: null, departed_at: null, ...point('morro') }]));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver({ ...RIDE, driver_name: 'QA Triciclo', vehicle_type: 'triciclo' } as never);
  useRideStore.getState().setFlowStep('active');
});

async function shows(km: string) {
  await renderScreen(RideActiveView);
  await waitFor(() => expect(screenText()).toContain(km), 10_000);
}

it('with the switch on: the way round', async () => {
  switchOn = true;
  await shows('19.4 km');
});

it('with the switch off: the straight line, as always', async () => {
  switchOn = false;
  await shows('1.5 km');
  expect(screenText()).not.toContain('3.7 km');
});

// The next stop is across the bay too and nobody measured the way to it: 8 minutes in a straight
// line for a tricycle that needs an hour is worse than no figure.
it.each([['on', true], ['off', false]] as const)('with the switch %s, the minutes to a stop across the bay', async (_name, on) => {
  switchOn = on;
  useRideStore.getState().setActiveRide({ ...RIDE, status: 'in_progress' } as never);
  await renderScreen(RideActiveView);
  await waitFor(() => expect(screenText()).toContain(on ? '19.4 km restantes' : '3.7 km restantes'), 10_000);
  expect(screenText()).toContain('Próxima parada: El faro');
  expect(screenText().includes('Llegas a la parada en ~8 min')).toBe(!on);
});
