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
import { act } from 'react';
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

/**
 * The router: a real-looking route from El Capitolio. Back, the map's request
 * (useRoutePolyline) and the quote's (rideService) get different answers, as
 * two independent requests can (cross-review TG106-01, round 2): the map 500 m
 * and late, the quote ~0 m.
 */
const router = vi.hoisted(() => ({
  mapReverse: null as null | (() => void),
  answer: async (from: { lat: number }) => {
    if (from.lat < 23.136) return { coordinates: [] as [number, number][], distance_m: 4300, duration_s: 600 };
    if (new Error().stack?.includes('useRoutePolyline')) {
      await new Promise<void>((resolve) => { router.mapReverse = resolve; });
      return { coordinates: [] as [number, number][], distance_m: 500, duration_s: 120 };
    }
    return { coordinates: [] as [number, number][], distance_m: 3, duration_s: 1 };
  },
}));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...actual,
    fetchRoute: vi.fn((from: { lat: number }) => router.answer(from)),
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
  // Seen before: the first time, the hint about moving a pin is in the place of the distance (TG-8).
  await AsyncStorage.setItem('@tricigo/drag_hint_seen', '1');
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

    // The quote got 3 m and lifted it (plausibleRoute). The pill shows the
    // quote's distance as soon as it lands, while the map's request is still out.
    const quoteKm = await waitFor(() => {
      const d = useRideStore.getState().fareEstimate?.estimated_distance_m;
      expect(d).toBeGreaterThan(1000);
      return (d! / 1000).toFixed(1);
    });
    await waitFor(() => expect(pillKm()).toBe(quoteKm));
    expect(router.mapReverse).not.toBeNull();

    // The map's late 500 m does not change it.
    await act(async () => { router.mapReverse?.(); });
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    expect(pillKm()).toBe(quoteKm);
    expect(pillKm()).not.toBe('0.0');
  }, 30000);
});
