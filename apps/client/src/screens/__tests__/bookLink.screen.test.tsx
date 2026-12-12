// ============================================================
// TG-105: tricigo://book?lat&lng&address opens the app with a destination. The
// text of the link is one more source of an address: the rider reads the clean
// one, "Cerca de …" or "Punto en el mapa", and the ride keeps what the server
// turns into the real corner (00546), never a Plus code.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

const link = vi.hoisted(() => ({ url: '' }));
vi.mock('expo-linking', () => ({
  addEventListener: () => ({ remove: () => undefined }),
  getInitialURL: async () => link.url,
  parse: (url: string) => {
    const u = new URL(url);
    return { path: u.host, queryParams: Object.fromEntries(u.searchParams) };
  },
}));
vi.mock('@/lib/authLink', () => ({ handleAuthLink: async () => false }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

import { useDeepLinkHandler } from '@/hooks/useDeepLinkHandler';
import HomeScreen from '../../../app/(tabs)/index';

const { setFakeLocation } = Location as unknown as { setFakeLocation: (latitude: number, longitude: number) => void };
const RIDER = { id: '11111111-1111-4111-8111-111111111112', phone: '+5350000002', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as const;
const RAW = /-?\d{1,2}\.\d{3,}\s*,|[23456789CFGHJMPQRVWX]{4}\+[23456789CFGHJMPQRVWX]{2,}/;

function App() {
  useDeepLinkHandler();
  return <HomeScreen />;
}

let backend: FakeSupabase;

beforeEach(async () => {
  setFakeLocation(20.352, -74.503);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('a booking link (TG-105)', () => {
  for (const [what, query, shown, kept] of [
    ['no address', '', 'Punto en el mapa', '20.35000, -74.50000'],
    ['a coordinate', '20.35000, -74.50000', 'Punto en el mapa', '20.35000, -74.50000'],
    ['a Plus code', '4JG2+X45, Baracoa, Cuba', 'Cerca de Baracoa', 'Cerca de Baracoa'],
    ['an address', 'Calle Martí #12, Baracoa, Cuba', 'Calle Martí #12, Baracoa', 'Calle Martí #12, Baracoa'],
  ] as const) {
    it(`with ${what} shows "${shown}"`, async () => {
      link.url = `tricigo://book?lat=20.35&lng=-74.5&address=${encodeURIComponent(query)}`;
      await renderScreen(App);
      await waitFor(() => expect(useRideStore.getState().draft.dropoff?.address).toBe(kept), 8000);
      await waitFor(() => expect(screenText()).toContain(shown), 8000);
      expect(screenText()).not.toMatch(RAW);
    }, 30000);
  }
});
