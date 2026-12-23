// ============================================================
// Adding a stop to a trip in progress that makes it longer than the longest ride
// TriciGo does (TG-397). The 50 km did not count the stops: with two far ones a
// ride passed 200 km and the driver could not finish it.
//
// The real screen, store and services over a fake backend. The map, the routes
// and the address search are left out: the search gives the stop of each case.
// ============================================================

import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { GeoPoint } from '@tricigo/utils';

const chosen = vi.hoisted(() => ({ stop: null as unknown }));
vi.mock('@/components/AddressSearchInput', () => ({
  AddressSearchInput: (props: { onSelect: (address: string, location: GeoPoint) => void }) =>
    createElement('button', { onClick: () => props.onSelect('Parada', chosen.stop as GeoPoint) }, 'Elegir la parada'),
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => null,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));

import { rideService } from '@tricigo/api';
import { RideActiveView } from '@/components/RideActiveView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

const VARADERO: GeoPoint = { latitude: 23.1557, longitude: -81.2442 };
const NEARBY: GeoPoint = { latitude: 23.1267, longitude: -82.3497 };
const TOO_FAR = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'auto_standard', status: 'in_progress', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 1544, estimated_distance_m: 5000, estimated_duration_s: 600,
  final_fare_cup: null, scheduled_at: null, is_scheduled: false, accepted_at: new Date().toISOString(),
  canceled_at: null, share_token: null, created_at: new Date().toISOString(),
};

let backend: FakeSupabase;
const stopInserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));

beforeEach(async () => {
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue({ unsubscribe: () => {} } as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1844 }));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver({ ...RIDE, driver_name: 'QA Auto', vehicle_type: 'auto' } as never);
  useRideStore.getState().setFlowStep('active');
});
afterEach(() => { vi.restoreAllMocks(); });

async function choose(stop: GeoPoint) {
  chosen.stop = stop;
  await renderScreen(RideActiveView);
  await press(getButton('Agregar parada'));
  await press(getButton('Elegir la parada'));
}

it('says why a far stop cannot be added, and leaves the search open for another one', async () => {
  await choose(VARADERO);
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('El viaje es demasiado largo', TOO_FAR));
  expect(screenText()).not.toContain('Confirmar parada');
  expect(stopInserts()).toHaveLength(0);

  chosen.stop = NEARBY;
  await press(getButton('Elegir la parada'));
  await waitFor(() => getButton('Confirmar parada'));
});

it('says the same when it is the server that refuses the stop (00797)', async () => {
  backend.onPath('/rest/v1/ride_waypoints', (req) => (req.method === 'POST'
    ? json({ code: 'P0001', message: 'Con las paradas, el viaje mide más de 50 km.', details: 'waypoint_too_far', hint: null }, { status: 400 })
    : emptyRestResponse(req)));
  await choose(NEARBY);
  await press(await waitFor(() => getButton('Confirmar parada')));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('El viaje es demasiado largo', TOO_FAR));
  expect(stopInserts()).toHaveLength(1);
  expect(screenText()).not.toContain('Confirmar parada');
});
