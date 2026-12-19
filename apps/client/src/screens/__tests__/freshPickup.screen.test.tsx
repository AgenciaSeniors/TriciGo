// ============================================================
// TG-355: the automatic pickup is where the rider is now, on the real home
// screen (app/(tabs)/index.tsx).
//
// 1. Fresh open with an old last known fix (Havana) and the phone elsewhere
//    (Santiago): the pickup is the new fix, not the old one.
// 2. The app stays open, the phone moves (Miramar), the rider comes back: the
//    automatic pickup follows. A pickup the rider chose stays.
// 3. An automatic pickup far from the rider asks before requesting.
// 4. A failing GPS keeps today's behavior: the old fix, and booking goes on.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { Alert, AppState } from 'react-native';
import * as Location from 'expo-location';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { rememberLatestFix, resetLatestFixForTests } from '@/lib/freshPickup';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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
const MIRAMAR = { latitude: 23.1203, longitude: -82.4253 };
const SANTIAGO = { latitude: 20.0247, longitude: -75.8219 };

const fix = (p: { latitude: number; longitude: number }) => ({
  coords: { ...p, altitude: null, accuracy: 10, altitudeAccuracy: null, heading: null, speed: null },
  timestamp: Date.now() - 77 * 60_000,
});

let backend: FakeSupabase;
let appStateListeners: Array<(state: string) => void> = [];

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  // The corner the server knows for each place.
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', (req) => {
    const lat = Number((req.body as { p_lat?: number }).p_lat);
    if (lat < 21) return json([{ main_street: 'Enramadas', cross_streets: ['Calvario', 'Carnicería'], municipality: 'Santiago de Cuba' }]);
    if (lat < 23.13) return json([{ main_street: 'Quinta Avenida', cross_streets: ['60', '62'], municipality: 'Playa' }]);
    return json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]);
  });
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333333', created_at: new Date().toISOString() }, { status: 201 });
  });

  appStateListeners = [];
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
    appStateListeners.push(listener);
    return { remove: () => {} };
  }) as never);

  resetLatestFixForTests();
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const pickupLat = () => useRideStore.getState().draft.pickup?.location.latitude;

async function backToTheApp() {
  await act(async () => { for (const l of appStateListeners) l('active'); });
}

describe('TG-355: the automatic pickup is where the rider is now', { timeout: 30_000 }, () => {
  it('a fresh open ignores a last known fix 1 h 17 min old and uses a new one', async () => {
    // The phone remembers El Capitolio (old); a max-age request gets nothing.
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (opts?: { maxAge?: number }) =>
      opts?.maxAge ? null : fix(CAPITOLIO)) as never);
    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(SANTIAGO.latitude, SANTIAGO.longitude);

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Enramadas'), 15_000);
    expect(pickupLat()).toBeCloseTo(SANTIAGO.latitude, 3);
    expect(useRideStore.getState().prefetchedPickup?.location.latitude).toBeCloseTo(SANTIAGO.latitude, 3);
  });

  it('coming back to the app after moving moves the automatic pickup', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);

    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Quinta Avenida'), 15_000);
    expect(pickupLat()).toBeCloseTo(MIRAMAR.latitude, 3);
  });

  it('a pickup the rider chose stays when they come back elsewhere', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await act(async () => {
      useRideStore.getState().setPickup('Hotel Nacional', { latitude: 23.1436, longitude: -82.3815 });
    });

    (Location as unknown as { setFakeLocation: (a: number, b: number) => void }).setFakeLocation(MIRAMAR.latitude, MIRAMAR.longitude);
    await backToTheApp();
    await new Promise((r) => setTimeout(r, 300));
    expect(useRideStore.getState().draft.pickup?.address).toBe('Hotel Nacional');
  });

  it('a failing GPS keeps the old fix, as before, and does not block', async () => {
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (opts?: { maxAge?: number }) =>
      opts?.maxAge ? null : fix(CAPITOLIO)) as never);
    vi.mocked(Location.getCurrentPositionAsync).mockRejectedValue(new Error('Location request timed out'));

    await renderScreen(HomeScreen);
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    expect(pickupLat()).toBeCloseTo(CAPITOLIO.latitude, 3);
  });

  it('asks before requesting when the automatic pickup is far from the rider', async () => {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toContain('Prado'), 15_000);
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    const request = 'Solicitar viaje Triciclo · 1,250 CUP';
    await waitFor(() => getButton(request), 15_000);

    // The GPS now says Santiago; the pickup is still the automatic El Capitolio.
    rememberLatestFix(SANTIAGO);
    vi.mocked(Alert.alert).mockClear();
    await press(getButton(request));

    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = vi.mocked(Alert.alert).mock.calls[0]!;
    expect(title).toBe(tr('home.pickup_far_title', { ns: 'rider' }));
    const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(inserts()).toHaveLength(0);

    // "Pedir igual" requests.
    const go = (buttons as Array<{ text: string; onPress?: () => void }>).find((b) => b.text === tr('home.pickup_far_confirm', { ns: 'rider' }));
    await act(async () => { go?.onPress?.(); });
    await waitFor(() => expect(inserts()).toHaveLength(1), 15_000);
  });
});
