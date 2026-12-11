// ============================================================
// TG-106: the booking sheet when no price comes.
//
// The request button used to turn into a disabled "No pudimos calcular la
// tarifa", with no reason and no way to try again: the rider waited for the
// 60 s re-price or left. Now the reason sits above the button, and the button
// says "Reintentar" and prices the trip again on the tap.
//
// Same setup as bookRide.screen.test.tsx: the real screen, stores, useRide and
// rideService against a fake backend; only the Mapbox map is left out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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

const PRICED = 'Solicitar viaje Triciclo · 1,250 CUP';
const NO_CONNECTION = 'Sin conexión a internet';

let backend: FakeSupabase;
/** While true, the fare config does not answer: the connection is down. */
let offline = true;

beforeEach(async () => {
  offline = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    if (offline) throw new TypeError('Network request failed');
    return restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []);
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Home → search → "Hotel Nacional", with the connection down. */
async function pickDestinationWithoutConnection() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
}

const RETRY = () => tr('home.retry_estimate', { ns: 'rider' });

describe('no price for the trip', () => {
  it('says why above the button, and the button retries', async () => {
    await pickDestinationWithoutConnection();

    const retry = await waitFor(() => getButton(RETRY()));
    expect(isDisabled(retry)).toBe(false);
    // The reason, outside the button: the connection.
    expect(screenText()).toContain(NO_CONNECTION);
    expect(screenText()).not.toContain(PRICED);

    offline = false;
    const before = backend.requests.filter((r) => r.path.startsWith('/rest/v1/service_type_configs')).length;
    await press(retry);

    await waitFor(() => getButton(PRICED));
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/service_type_configs')).length).toBeGreaterThan(before);
    expect(screenText()).not.toContain(NO_CONNECTION);
  }, 30000);
});
