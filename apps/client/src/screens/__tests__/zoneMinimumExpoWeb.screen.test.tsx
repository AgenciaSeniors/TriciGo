// ============================================================
// Expo Web, a price set by a zone minimum (00725, TG-36).
//
// The phone names the zone under the price. The Expo Web home showed the higher
// price alone.
//
// The real screen, services and estimate against a fake backend. The map and the
// address search are stubs: each field is one button that picks its place.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const PLACES = {
  Origen: { address: 'Terminal 3, Aeropuerto José Martí', latitude: 22.9978, longitude: -82.4076 },
  Destino: { address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0] as keyof typeof PLACES;
    return <button type="button" onClick={() => onSelect(PLACES[field])}>{`elegir ${field}`}</button>;
  },
}));

import { useAuthStore } from '@/stores/auth.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
  per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const phone = Platform.OS;
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
    json(['triciclo_basico', 'moto_standard'].map((service_type) => ({ service_type, min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }))));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => { (Platform as { OS: string }).OS = phone; });

it('names the zone that set the price, and only then', async () => {
  const note = tr('ride.zone_min_fare_note', { ns: 'rider', zone: 'Aeropuerto José Martí' });
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  await waitFor(() => expect(screenText()).toContain('24,500 CUP'), 15000);
  expect(screenText()).toContain(note);

  // The Auto of this route has no zone minimum.
  await press(getButton(/^Auto/));
  expect(screenText()).not.toContain(note);
}, 30000);
