// ============================================================
// Ride detail (app/ride/[id].tsx) of a ride that ended more than a day ago:
// TG-149.
//
// get_assigned_driver_info only answers rides with that driver from the last
// 24 hours, so a day later the detail lost the driver: no name, no "Objeto
// perdido", no "Bloquear conductor" (and no "Calificar al conductor", TG-82).
// rideService.getRideWithDriver now falls back to get_finished_ride_driver
// (00734) for the rider's own completed or disputed ride: the driver's user id
// and first name + initial, nothing else. The screen did not change.
//
// Everything below the screen is real (rideService, blockService, the feature
// flags) against a fake backend over HTTP. Only the Mapbox map is replaced.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { useAuthStore } from '@/stores/auth.store';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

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

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const DRIVER_PROFILE_ID = '44444444-4444-4444-8444-444444444444';
const DRIVER_USER_ID = '55555555-5555-4555-8555-555555555555';

const daysAgo = (days: number, minutes = 0) =>
  new Date(Date.now() - days * 86_400_000 + minutes * 60_000).toISOString();

// A ride that ended 30 days ago.
const RIDE = {
  id: RIDE_ID,
  customer_id: RIDER.id,
  driver_id: DRIVER_PROFILE_ID,
  status: 'completed',
  ride_mode: 'passenger',
  service_type: 'triciclo_basico',
  payment_method: 'cash',
  pickup_address: 'El Capitolio',
  dropoff_address: '23 y 12, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1418,
  dropoff_lng: -82.3806,
  estimated_fare_cup: 2240,
  final_fare_cup: 2240,
  final_fare_trc: 2240,
  discount_amount_cup: 0,
  estimated_distance_m: 3200,
  actual_distance_m: null,
  estimated_duration_s: 1920,
  actual_duration_s: null,
  created_at: daysAgo(30),
  accepted_at: daysAgo(30, 1),
  pickup_at: daysAgo(30, 10),
  completed_at: daysAgo(30, 25),
  canceled_at: null,
  share_token: null,
  vehicle_id: null,
};

let backend: FakeSupabase;

function requested(path: string): boolean {
  return backend.requests.some((r) => r.path.startsWith(path));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  // More than a day later, the 24-hour lookup answers nothing.
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([]));
  backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () =>
    json([{ driver_user_id: DRIVER_USER_ID, driver_display_name: 'Carlos P.' }]),
  );
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));

  setSearchParams({ id: RIDE_ID });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openDetail() {
  await renderScreen(RideDetailScreen);
  await waitFor(() => getByText('Detalle del viaje'));
  await waitFor(() => expect(requested('/rest/v1/rpc/get_finished_ride_driver')).toBe(true));
}

describe('detail of a ride that ended 30 days ago', () => {
  it('still names the driver, with first name and initial only', async () => {
    await openDetail();

    await waitFor(() => getByText('Carlos P.'));
    const finished = backend.requests.find((r) => r.path.startsWith('/rest/v1/rpc/get_finished_ride_driver'));
    expect(finished?.body).toEqual({ p_ride_id: RIDE_ID });
    // Nothing of the contact data behind the 24-hour window is asked for.
    expect(requested('/rest/v1/rpc/get_ride_contact_info')).toBe(false);
    expect(requested('/rest/v1/vehicles')).toBe(false);
  }, 30000);

  it('offers "Objeto perdido" for that driver', async () => {
    await openDetail();

    await press(await waitFor(() => getButton('Objeto perdido')));
    expect(router.push).toHaveBeenCalledWith(`/ride/lost-item/${RIDE_ID}?driverId=${DRIVER_USER_ID}`);
  }, 30000);

  it('blocks that driver', async () => {
    await openDetail();

    await press(await waitFor(() => getButton('Bloquear conductor')));
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    const buttons = vi.mocked(Alert.alert).mock.calls[0]![2] as Array<{ text: string; onPress?: () => unknown }>;
    await buttons.find((b) => b.text === 'Bloquear')!.onPress!();

    await waitFor(() => expect(requested('/rest/v1/rpc/block_user')).toBe(true));
    const block = backend.requests.find((r) => r.path.startsWith('/rest/v1/rpc/block_user'));
    expect(block?.body).toMatchObject({ p_blocked_id: DRIVER_USER_ID });
  }, 30000);

  it('shows the ride without the driver while 00734 is not applied (PGRST202)', async () => {
    backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () =>
      json(
        { code: 'PGRST202', message: 'Could not find the function public.get_finished_ride_driver(p_ride_id) in the schema cache' },
        { status: 404 },
      ),
    );
    await openDetail();

    expect(screenText()).toContain('El Capitolio');
    expect(screenText()).not.toContain('Bloquear conductor');
    // The formal report needs a driver, but support can still help with this ride (TG-112).
    await press(getButton('Objeto perdido'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/profile/help', params: { newTicket: 'lost_item', rideId: RIDE_ID } });
  }, 30000);
});
