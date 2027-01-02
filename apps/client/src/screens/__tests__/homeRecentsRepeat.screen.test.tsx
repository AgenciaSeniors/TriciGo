// ============================================================
// TG-105, part 2, on the rider's home screen (app/(tabs)/index.tsx).
//
// Recientes listed "23 y 12, 4JG2+X45, La Habana" and TU ÚLTIMO VIAJE offered
// "¿Volver a 23 y 12, La Habana?": one place, twice (capture pas/02). Now
// Recientes leaves out the place the card already offers (the same clean
// text, a few metres apart), and keeps every other place.
//
// The setup is the one of returnSuggestion.screen.test.tsx: everything below
// the screen is real, against a fake backend over HTTP.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { getButton, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
// The road route comes from Mapbox/OSRM, which a screen test cannot reach. A
// straight line between the two points stands in for it, so the route pill
// ("0.0 km · ~1 min" in the report) has a distance to show.
vi.mock('@/hooks/useRoutePolyline', async () => {
  const { haversineDistance } = await import('@tricigo/utils');
  type P = { latitude: number; longitude: number } | null | undefined;
  return {
    useRoutePolyline: (a: P, b: P) =>
      a && b
        ? { coordinates: [a, b], distanceM: haversineDistance(a, b), durationS: 60 }
        : { coordinates: null, distanceM: null, durationS: null },
  };
});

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

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const CORNER_23_12 = { latitude: 23.1384, longitude: -82.3978 };
// The Plaza de la Revolución: far from both ends of the last ride.
const PLAZA = { latitude: 23.1225, longitude: -82.3848 };

// The last completed ride, as the rides table returns it (the coordinates come
// from the generated pickup_lat/… columns).
const LAST_RIDE = {
  id: '44444444-4444-4444-8444-444444444444',
  customer_id: RIDER.id,
  status: 'completed',
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'El Capitolio, Prado',
  pickup_lat: CAPITOLIO.latitude,
  pickup_lng: CAPITOLIO.longitude,
  dropoff_address: 'Calle 23 y 12, Vedado',
  dropoff_lat: CORNER_23_12.latitude,
  dropoff_lng: CORNER_23_12.longitude,
  dropoff_notes: null,
  estimated_fare_cup: 1500,
  created_at: '2026-12-06T15:00:00.000Z',
};

// The screen-test stub of expo-location (packages/screen-test/src/stubs) adds
// setFakeLocation; the real module's types do not have it.
const setFakeLocation = (Location as unknown as { setFakeLocation(latitude: number, longitude: number): void }).setFakeLocation;

let backend: FakeSupabase;

function isLastRideQuery(req: FakeRequest): boolean {
  const path = decodeURIComponent(req.path);
  return req.method === 'GET' && path.startsWith('/rest/v1/rides') && path.includes('status=in.(completed)');
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => (isLastRideQuery(req) ? restRowsResponse(req, [LAST_RIDE]) : emptyRestResponse(req)));

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** The home, once the last ride has loaded. */
async function openHome() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await waitFor(() => expect(backend.requests.some(isLastRideQuery)).toBe(true));
}

const RECENTS_KEY = '@tricigo/recent_addresses';

describe('Recientes and "Tu último viaje" on the home (TG-105)', () => {
  it('the place the card offers is not repeated in Recientes', async () => {
    await AsyncStorage.setItem(RECENTS_KEY, JSON.stringify([
      { address: 'Calle 23 y 12, 4JG2+X45, Vedado', latitude: CORNER_23_12.latitude + 0.00003, longitude: CORNER_23_12.longitude, timestamp: Date.now() },
      { address: 'Hotel Nacional, Vedado', latitude: 23.143, longitude: -82.383, timestamp: Date.now() },
    ]));
    setFakeLocation(PLAZA.latitude, PLAZA.longitude);
    await openHome();

    await waitFor(() => getButton('Volver a Calle 23 y 12, Vedado'));
    await waitFor(() => getByText('Hotel Nacional, Vedado'));
    expect(screenText().match(/Calle 23 y 12, Vedado/g)).toHaveLength(1);
  }, 30000);

  it('a recent place near the card but with another text stays', async () => {
    await AsyncStorage.setItem(RECENTS_KEY, JSON.stringify([
      { address: 'Calle 23 #1001, Vedado', latitude: CORNER_23_12.latitude + 0.0001, longitude: CORNER_23_12.longitude, timestamp: Date.now() },
    ]));
    setFakeLocation(PLAZA.latitude, PLAZA.longitude);
    await openHome();

    await waitFor(() => getButton('Volver a Calle 23 y 12, Vedado'));
    await waitFor(() => getByText('Calle 23 #1001, Vedado'));
  }, 30000);
});
