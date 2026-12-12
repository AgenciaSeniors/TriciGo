// ============================================================
// TG-106 (cross-review TG106-01): with the same two points the booking sheet
// read "0.5 km" one way and "0.0 km" with pickup and destination swapped. The
// router can snap both points onto one street segment and answer ~0 m. The
// distance pill on the map and the quote use the same rule (plausibleRoute):
// a route shorter than the straight line is lifted, so the pill never reads
// "0.0 km" next to a quote that does not.
//
// Same setup as bookRide.screen.test.tsx; only the router is replaced, so it
// can answer differently in each direction.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

/** The router: a real-looking route from El Capitolio, and ~0 m back. */
const router = vi.hoisted(() => ({
  answer: (from: { lat: number }) =>
    from.lat < 23.136
      ? { coordinates: [] as [number, number][], distance_m: 4300, duration_s: 600 }
      : { coordinates: [] as [number, number][], distance_m: 3, duration_s: 1 },
}));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...actual,
    fetchRoute: vi.fn(async (from: { lat: number }) => router.answer(from)),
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

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []));

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** The km of the distance pill on the map ("4.3 km · ~10 min"). */
const pillKm = () => /(\d+\.\d) km · ~\d+ min/.exec(screenText())?.[1];

describe('the distance pill with the points swapped', () => {
  it('never reads "0.0 km" when the router answers ~0 m the other way round', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    await waitFor(() => expect(pillKm()).toBe('4.3'));

    await press(getButton('Intercambiar recogida y destino'));

    // The router answered 3 m: the pill shows the straight-line estimate, the
    // same distance as the quote (estimated_distance_m), never 0.0 km.
    await waitFor(() => expect(pillKm()).not.toBe('4.3'));
    expect(pillKm()).not.toBe('0.0');
    const quoteKm = await waitFor(() => {
      const d = useRideStore.getState().fareEstimate?.estimated_distance_m;
      expect(d).toBeGreaterThan(1000);
      return (d! / 1000).toFixed(1);
    });
    expect(pillKm()).toBe(quoteKm);
  }, 30000);
});
