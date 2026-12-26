// ============================================================
// TG-100: the small texts of the rider's home cards read in both themes.
//
// In the dark theme «¿Volver a» and the two detail lines of a place with a
// discount were `ink.subtle` on the card, 4.29:1, and the discount badge was white
// on the brand orange, 3.33:1 in both. A text of that size needs 4.5:1. The badge
// follows the rule of the app: black on orange.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode } from '@/stores/theme.store';
import HomeScreen from '../../../app/(tabs)/index';
import type { Scheme } from '../../../../driver/src/screens/__tests__/support/nativewindColors';
import { startPhone } from '../../../../driver/src/screens/__tests__/support/phoneAppearance';
import { measureText, NORMAL_TEXT } from '../../../../driver/src/screens/__tests__/support/textOnSurface';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('../../../../driver/src/screens/__tests__/support/nativewindColors'))
    .classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('../../../../driver/src/screens/__tests__/support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('../../../../driver/src/screens/__tests__/support/phoneAppearance')).nativewind);
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const LAST_RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, status: 'completed', service_type: 'triciclo_basico',
  ride_mode: 'passenger', payment_method: 'cash', pickup_address: 'El Capitolio, Prado', pickup_lat: CAPITOLIO.latitude,
  pickup_lng: CAPITOLIO.longitude, dropoff_address: 'Calle 23 y 12, Vedado', dropoff_lat: 23.1384, dropoff_lng: -82.3978,
  dropoff_notes: null, estimated_fare_cup: 1500, created_at: '2026-12-06T15:00:00.000Z',
};
const PARTNER = {
  id: '55555555-5555-4555-8555-555555555555', name: 'Café de prueba', category: 'restaurant', tagline: 'Un café con tu viaje',
  municipality: 'Centro Habana', discount_percent: 12, distance_m: 640, photo_url: null, ...CAPITOLIO,
};
// The stub of expo-location adds setFakeLocation.
const { setFakeLocation } = Location as unknown as { setFakeLocation(latitude: number, longitude: number): void };

let backend: FakeSupabase;
const isLastRide = (req: FakeRequest) => decodeURIComponent(req.path).includes('status=in.(completed)');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_nearby_partner_places', () => json([PARTNER]));
  backend.onPath('/rest/v1/rides', (req) => (isLastRide(req) ? restRowsResponse(req, [LAST_RIDE]) : emptyRestResponse(req)));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  setFakeLocation(23.13845, -82.39775); // at the end of the last ride: the card offers the way back
});

afterEach(() => {
  startPhone('light');
  setThemeMode('light');
});

describe.each(['light', 'dark'] as const)('the home cards in the %s theme (TG-100)', (scheme: Scheme) => {
  it.each(['¿Volver a', 'Un café con tu viaje', 'CENTRO HABANA · 0.6 KM', '-12% EN TU VIAJE'])('«%s» reads', async (text) => {
    startPhone(scheme);
    setThemeMode(scheme);
    await renderScreen(HomeScreen);
    await waitFor(() => getByText(text));
    const { ratio, label } = await measureText(getByText(text), scheme);
    expect(ratio, label).toBeGreaterThanOrEqual(NORMAL_TEXT);
  });
});
