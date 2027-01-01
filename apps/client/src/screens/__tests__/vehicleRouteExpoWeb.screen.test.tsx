// ============================================================
// Expo Web, a trip across the bay in a vehicle that may not use the tunnel (TG-89): the map draws the
// way round and the price says why. An Auto keeps the car's route.
// The real screen, services and estimate; the router answers with real routes.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { resetVehicleRoutes } from '@tricigo/api';
import { routeFixture } from '../../../../../packages/utils/src/__tests__/fixtures/vehicleRoutes';

const PLACES = {
  Origen: { address: 'Camilo Cienfuegos, Habana del Este', latitude: 23.15941, longitude: -82.32786 },
  Destino: { address: 'Coppelia, Vedado', latitude: 23.13933, longitude: -82.38238 },
};
const h = vi.hoisted(() => ({ line: [] as [number, number][], roundIsDown: false, carReads: 0, aroundReads: 0 }));

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({
  WebMapView: ({ routeCoords }: { routeCoords?: [number, number][] }) => { h.line = routeCoords ?? []; return null; },
}));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0] as keyof typeof PLACES;
    return <button type="button" onClick={() => onSelect(PLACES[field])}>{`elegir ${field}`}</button>;
  },
}));
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  fetchRoute: async () => { h.carReads++; return routeFixture('habana-del-este', 'vedado', 'today'); },
  fetchMultiStopRoute: async () => { h.aroundReads++; return h.roundIsDown ? null : routeFixture('habana-del-este', 'vedado', 'allowed'); },
}));

import { useAuthStore } from '@/stores/auth.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const phone = Platform.OS;
let backend: FakeSupabase;
let switchOn: boolean;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  h.roundIsDown = false;
  h.carReads = h.aroundReads = 0;
  switchOn = true;
  resetVehicleRoutes();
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
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => { (Platform as { OS: string }).OS = phone; });

it('draws and prices the way each vehicle can go', async () => {
  const goesRound = () => h.line.some(([lat]) => lat < 23.121);
  const note = tr('ride.route_goes_around', { ns: 'rider', place: 'Túnel de la bahía', distance: '17.8 km' });
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  await waitFor(() => expect(screenText()).toContain('2,677 CUP'), 15000);
  expect(screenText()).toContain(note);
  expect(getButton(/^Triciclo/).contains(document.querySelector('[data-testid="vehicle-route-note"]'))).toBe(true);
  expect(document.querySelectorAll('[data-testid="vehicle-route-note"]')).toHaveLength(1);
  await waitFor(() => expect(goesRound()).toBe(true));

  await press(getButton(/^Auto/));
  expect(screenText()).not.toContain(note);
  await waitFor(() => expect(goesRound()).toBe(false));
  expect(h.line.length).toBeGreaterThan(10);
}, 40000);

it('a price without the way round keeps its line, although the map finds one later', async () => {
  h.roundIsDown = true;
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  await waitFor(() => expect(screenText()).toContain('1,299 CUP'), 15000);
  h.roundIsDown = false;
  await press(getButton(/^Auto/));
  await press(getButton(/^Triciclo/));
  await new Promise((done) => { setTimeout(done, 300); });
  expect(screenText()).toContain(tr('ride.route_may_be_longer', { ns: 'rider', place: 'Túnel de la bahía' }));
  await waitFor(() => expect(h.line.length).toBeGreaterThan(10));
  expect(h.line.some(([lat]) => lat < 23.121)).toBe(false);
  expect(getButton(/^Triciclo/).contains(document.querySelector('[data-testid="vehicle-route-note"]'))).toBe(true);
}, 40000);

it('reads on opening, shares the off answer with the quote and never asks for a detour', async () => {
  switchOn = false;
  await renderScreen(HomeScreen);
  await waitFor(() => expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1));
  expect([h.carReads, h.aroundReads]).toEqual([0, 0]);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  await waitFor(() => getButton(/^Triciclo.*1,299/), 15000);
  expect(h.aroundReads).toBe(0);
  expect(backend.requests.filter((r) => r.path.includes('vehicle_routes_enabled'))).toHaveLength(1);
  expect(document.querySelector('[data-testid="vehicle-route-note"]')).toBeNull();
}, 40000);
