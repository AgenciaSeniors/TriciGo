// ============================================================
// TG-89: a rider in Habana del Este asks for a trip across the bay. A tricycle may not use the tunnel.
//
// With the switch on, the price, the kilometres and the line on the map are the way round, and the
// screen says why; an Auto stays on the car's route. With it off, all is as before. If the way round
// does not come, the rider still gets a price and can ask for the ride.
//
// Real screen, services and estimate against a fake backend; the router answers with real routes.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { clearRouteCache, tunnelBetween } from '@tricigo/utils';
import { resetVehicleRoutes } from '@tricigo/api';
import { setFakeLocation } from '../../../../../packages/screen-test/src/stubs/expo-location';
import { routeFixture } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

const h = vi.hoisted(() => ({ line: null as { latitude: number; longitude: number }[] | null, roundIsDown: false, carReads: 0, aroundReads: 0 }));
vi.mock('@/components/RideMapView', () => ({
  RideMapView: ({ routeCoordinates }: { routeCoordinates?: typeof h.line }) => { h.line = routeCoordinates ?? null; return null; },
}));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => { h.carReads++; return routeFixture('habana-del-este', 'vedado', 'today'); },
  fetchMultiStopRoute: async () => { h.aroundReads++; return h.roundIsDown ? null : routeFixture('habana-del-este', 'vedado', 'allowed'); },
}));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const WAIT = 15_000;
// 300 + km x 120 + min x 10: 7.498 km and 9.9 min by the tunnel, 17.81 km and 24 min round the bay.
const TUNNEL = '1,299 CUP';
const ROUND = '2,677 CUP';
let backend: FakeSupabase;
let switchOn: boolean;

beforeEach(async () => {
  switchOn = true;
  h.line = null;
  h.roundIsDown = false;
  h.carReads = h.aroundReads = 0;
  clearRouteCache();
  resetVehicleRoutes();
  setFakeLocation(23.15941, -82.32786);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('vehicle_routes_enabled') ? [{ value: switchOn }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: '22222222-2222-4222-8222-222222222222', slug, is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
      per_minute_rate_cup: 10, min_fare_cup: 100, max_passengers: 4,
    }] : []);
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function chooseTrip(price: string) {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1));
  expect([h.carReads, h.aroundReads]).toEqual([0, 0]);
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton(`Solicitar viaje Triciclo · ${price}`), WAIT);
}
const goesRound = () => (h.line ?? []).some((p) => p.latitude < 23.121);

describe('a tricycle across the bay', { timeout: 40_000 }, () => {
  it('with the switch on: price, kilometres and line go round the bay, and it says why', async () => {
    await chooseTrip(ROUND);
    expect(screenText()).toContain(tr('ride.route_goes_around', { ns: 'rider', place: 'Túnel de la bahía', distance: '17.8 km' }));
    const note = document.querySelector('[data-testid="vehicle-route-note"]')!;
    expect(getButton(/^Triciclo/).contains(note)).toBe(true);
    expect(document.querySelectorAll('[data-testid="vehicle-route-note"]')).toHaveLength(1);
    await waitFor(() => expect(goesRound()).toBe(true));

    // A car may use the tunnel: its own price, no note, the short line.
    await press(getButton(/^Auto/));
    await waitFor(() => getButton(`Solicitar viaje Auto · ${TUNNEL}`), WAIT);
    expect(screenText()).not.toContain('Túnel de la bahía');
    await waitFor(() => expect(goesRound()).toBe(false));
  });

  it("with the switch off: today's price and line, without a word", async () => {
    switchOn = false;
    await chooseTrip(TUNNEL);
    expect(screenText()).not.toContain('Túnel de la bahía');
    await waitFor(() => expect(h.line?.length).toBeGreaterThan(10));
    expect(goesRound()).toBe(false);
    expect(h.aroundReads).toBe(0);
    expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1);
  });

  it('when the way round does not come: the ride can still be asked for, and it warns', async () => {
    h.roundIsDown = true;
    await chooseTrip(TUNNEL);
    expect(screenText()).toContain(tr('ride.route_may_be_longer', { ns: 'rider', place: 'Túnel de la bahía' }));
    expect(getButton(/^Triciclo/).contains(document.querySelector('[data-testid="vehicle-route-note"]'))).toBe(true);
    expect(isDisabled(getButton(`Solicitar viaje Triciclo · ${TUNNEL}`))).toBe(false);

    // The network is back and the map finds the way round: the line stays the one of the price.
    h.roundIsDown = false;
    await press(getButton(/^Auto/));
    await press(getButton(/^Triciclo/));
    await waitFor(() => getButton(`Solicitar viaje Triciclo · ${TUNNEL}`), WAIT);
    await new Promise((done) => { setTimeout(done, 300); });
    await waitFor(() => expect(h.line?.length).toBeGreaterThan(10));
    expect(goesRound()).toBe(false);
  });

  it('keeps Auto selected while Moto is priced round the bay when only the direct leg crosses', async () => {
    await chooseTrip(ROUND);
    await press(getButton(/^Auto/));
    const stop = { lat: 23.11, lng: -82.33 };
    const ends = [{ lat: 23.15941, lng: -82.32786 }, { lat: 23.13933, lng: -82.38238 }];
    expect(tunnelBetween([ends[0]!, stop, ends[1]!], 'moto_standard')).toBeNull();
    expect(tunnelBetween(ends, 'moto_standard')).not.toBeNull();
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(500));
    await act(async () => {
      useRideStore.getState().addWaypoint();
      useRideStore.getState().updateWaypoint(0, 'Test stop', { latitude: stop.lat, longitude: stop.lng });
    });
    await waitFor(() => getButton('Solicitar viaje Auto · 1,799 CUP'), WAIT);
    expect(getButton(/^Moto/).textContent).toContain('3,177 CUP');
    expect(document.querySelector('[data-testid="vehicle-route-note"]')).toBeNull();
    await press(getButton(/^Moto/));
    expect(getButton(/^Moto/).contains(document.querySelector('[data-testid="vehicle-route-note"]'))).toBe(true);
    expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1);
  });
});
