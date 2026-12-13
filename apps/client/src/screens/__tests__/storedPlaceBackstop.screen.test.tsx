// ============================================================
// TG-105, cross-review round 5 (R2): a stored place whose address was a Plus
// code, far from every preset and with no geocoder, up to the INSERT into
// rides. The server's backstop (_ride_address_is_placeholder, 00546) turns
// "Cerca de …" and a coordinate into the real corner of the point; it keeps
// anything else as it comes, so "Baracoa" alone left the driver with a town.
//
// The whole home screen runs (search panel, stores, useRide, rideService)
// against a fake backend over HTTP; only the Mapbox map is left out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

// The test stub of expo-location can move the phone.
const { setFakeLocation } = Location as unknown as { setFakeLocation: (latitude: number, longitude: number) => void };

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

// The reviewer's point, near Baracoa: more than 5 km from every preset.
const BARACOA = { latitude: 20.35, longitude: -74.5 };

let backend: FakeSupabase;

function sentDropoffs(): unknown[] {
  return backend.requests
    .filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))
    .map((r) => (r.body as { dropoff_address: unknown }).dropoff_address);
}

/** The rule of `_ride_address_is_placeholder` (tg105CleanAddresses.test.ts reads it from the migration). */
const backstopResolves = (address: unknown) =>
  typeof address === 'string' && (address.startsWith('Cerca de ') || /^\s*-?\d{1,3}\.\d+\s*,\s*-?\d{1,3}\.\d+\s*$/.test(address));

/** A coordinate or a Plus code, as a person would see it. */
const RAW = /-?\d{1,2}\.\d{3,}\s*,|[23456789CFGHJMPQRVWX]{4}\+[23456789CFGHJMPQRVWX]{2,}/;

type Source = 'recent' | 'saved place' | 'suggestion';

async function bookStored(stored: string, shown: string, source: Source = 'recent') {
  if (source === 'recent') await AsyncStorage.setItem('@tricigo/recent_addresses', JSON.stringify([{ address: stored, ...BARACOA, timestamp: Date.now() }]));
  if (source === 'saved place') {
    backend.onPath('/rest/v1/customer_profiles', (req) =>
      restRowsResponse(req, [{ id: 'c1', user_id: RIDER.id, saved_locations: [{ label: 'La finca', address: stored, ...BARACOA }] }]));
  }
  if (source === 'suggestion') backend.onPath('/rest/v1/rpc/get_destination_suggestions', () => json([{ address: stored, ...BARACOA, score: 1, reason: 'frequent' }]));
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  const row = await waitFor(() => getByText(source === 'saved place' ? 'La finca' : shown), 8000);
  expect(screenText()).not.toMatch(RAW);
  await press(row);
  const request = await waitFor(() => getButton(/^Solicitar viaje Triciclo/), 8000);
  // The review: the pickup is a coordinate too, nothing here can name the point.
  await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toMatch(RAW), 12000);
  expect(screenText()).toContain(shown);
  expect(screenText()).not.toMatch(RAW);
  await press(request);
  await waitFor(() => expect(sentDropoffs()).toHaveLength(1), 8000);
  return sentDropoffs()[0];
}

beforeEach(async () => {
  setFakeLocation(20.352, -74.503);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // No corner, no place, no municipality: nothing on the phone can name the point.
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333333', created_at: new Date().toISOString() }, { status: 201 });
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('a stored Plus code far from every preset, without a geocoder (TG-105)', () => {
  it('"4JG2+X45, Baracoa, Cuba" reaches the server as text it resolves, never the town alone', async () => {
    const sent = await bookStored('4JG2+X45, Baracoa, Cuba', 'Cerca de Baracoa');
    expect(sent).toBe('Cerca de Baracoa');
    expect(backstopResolves(sent)).toBe(true);
  }, 30000);

  it('a bare Plus code reaches it as its coordinate, never the code', async () => {
    const sent = await bookStored('4JG2+X45', 'Punto en el mapa');
    expect(sent).toBe('20.35000, -74.50000');
    expect(backstopResolves(sent)).toBe(true);
  }, 30000);

  // Cross-review of the reduced scope (R1): the rule holds for every source.
  for (const source of ['recent', 'saved place', 'suggestion'] as const) {
    it(`a ${source} kept as a coordinate is read as "Punto en el mapa" and sent as it is`, async () => {
      expect(await bookStored('20.35000, -74.50000', 'Punto en el mapa', source)).toBe('20.35000, -74.50000');
    }, 30000);
  }
});
