// ============================================================
// Driver app: the pickup and the destination of a finished trip have one colour each, the same
// in the card of addresses as on the map right above it (TG-8). The destination is the orange
// pin of the map, and in the card orange used to be the pickup.
// ============================================================

import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { MAP_THEME } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { allClasses, compileNativewind, paints, parseColor, type Scheme } from './support/nativewindColors';
import TripDetailScreen from '../../../app/trip/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('react-native', async (original) =>
  (await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()));

const DRIVER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Conductor Prueba', role: 'driver' };
const RIDE = {
  id: '33200000-0000-4000-8000-000000000001', customer_id: 'c1', driver_id: 'd1', status: 'completed', ride_mode: 'passenger',
  service_type: 'moto_standard', payment_method: 'cash', pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado',
  estimated_fare_cup: 2900, final_fare_cup: 2900, discount_amount_cup: 0, surge_multiplier: 1, tip_amount: 0,
  created_at: '2026-12-10T15:00:00Z', completed_at: '2026-12-10T15:33:00Z',
};

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
  setSearchParams({ id: RIDE.id });
});

it.each<Scheme>(['light', 'dark'])('the destination is orange and the pickup neutral, as on the map (%s)', async (scheme) => {
  await renderScreen(TripDetailScreen);
  const row = (key: string, address: string) =>
    document.querySelector(`[aria-label="${tr(key, { ns: 'common', address })}"]`)!;
  await waitFor(() => expect(row('a11y.pickup_address', RIDE.pickup_address)).not.toBeNull());
  const nativewind = await compileNativewind(allClasses(document.body));
  const colour = (place: Element) => {
    const mark = place.firstElementChild!;
    return (paints(mark, 'borderColor', nativewind, scheme) ?? paints(mark, 'backgroundColor', nativewind, scheme))!.color;
  };
  const { pickup, halo } = MAP_THEME.light;
  expect(colour(row('a11y.dropoff_address', RIDE.dropoff_address))).toEqual(parseColor(halo.color));
  // The card is white in both themes: the disc is the one of the light map.
  expect(colour(row('a11y.pickup_address', RIDE.pickup_address))).toEqual(parseColor(pickup.disc));
});
