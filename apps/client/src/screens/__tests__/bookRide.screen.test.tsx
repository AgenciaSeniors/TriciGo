// ============================================================
// Rider booking, end to end on the home screen (app/(tabs)/index.tsx): TG-45.
//
// A signed-in rider opens the search, picks a destination, sees the price the
// pricing config gives and asks for the ride, which goes to the server as an
// INSERT into rides. The screen then waits for a driver. If the server refuses
// the ride, the rider stays on the review and reads why.
//
// Everything below the screen is real: the stores, useRide, rideService (the
// estimate and createRide) and the reverse geocoding, against a fake backend
// that answers over HTTP. Only the Mapbox map is left out: it needs a device,
// and booking does not depend on it. Nothing leaves the machine and no SMS is
// sent: the session is started in the fake backend, not by a login code.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import * as Location from 'expo-location';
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

const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// The triciclo fare config. The trip below is short, so the price is the
// minimum fare: 1,250 CUP. A screen that ignored the server's config would
// show something else.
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

// The rider stands at El Capitolio (the fake GPS); this is the corner the
// server knows there.
const PICKUP_CORNER = { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' };

let backend: FakeSupabase;

function rideInserts(): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  // Anything the test does not name: an empty table, an RPC with no result.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([PICKUP_CORNER]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Home → search → "Hotel Nacional" (a popular place) → the price for a triciclo. */
async function reviewTripToHotelNacional() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));

  // The search bar is a Pressable with the search role.
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));

  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
}

describe('rider books a ride from the home screen', () => {
  it('picks a destination, sees the price and asks for the ride', async () => {
    await reviewTripToHotelNacional();

    expect(screenText()).toContain('Calle O esq. 21, Vedado');
    expect(screenText()).toContain('Tarifa estimada');
    expect(screenText()).toContain('1,250 CUP');
    // The pickup comes from the server's corner for the GPS point, not raw coordinates.
    await waitFor(() => expect(screenText()).toContain('Prado'));
    expect(screenText()).not.toMatch(/23\.1352\d*, -82\.3597/);

    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({
      customer_id: RIDER.id,
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      estimated_fare_cup: 1250,
      dropoff_address: 'Calle O esq. 21, Vedado',
      ride_mode: 'passenger',
      status: 'searching',
    });
    expect((rideInserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Prado');
    expect(useRideStore.getState().flowStep).toBe('searching');
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  }, 30000);

  it('a ride the server refuses keeps the rider on the review, with the reason', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      return json(
        {
          code: 'P0001',
          message: 'La tarifa supera el máximo para este viaje. Vuelve a calcularla.',
          details: 'fare_above_ceiling',
          hint: null,
        },
        { status: 400 },
      );
    });
    await reviewTripToHotelNacional();

    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: expect.stringContaining('La tarifa supera el máximo para este viaje'),
        }),
      ),
    );

    expect(rideInserts()).toHaveLength(1);
    expect(useRideStore.getState().flowStep).toBe('selecting');
    expect(screenText()).not.toContain('Buscando conductor cercano…');
    // The rider can try again from the same screen.
    expect(getButton('Solicitar viaje Triciclo · 1,250 CUP')).toBeTruthy();
  }, 30000);

  it('a zone minimum (00725) sets the price, is named under it and goes to the server', async () => {
    // The rider stands at the airport's Terminal 3. The fake backend has no
    // geography: it answers this route with a zone minimum for the triciclo, as
    // get_zone_fare_minimums would for a ride that leaves the airport (in
    // production the airport has Auto and Confort rows). Another pickup than the
    // tests above also keeps the estimate's 20 s request cache out of the way.
    (Location as unknown as { setFakeLocation: (lat: number, lng: number) => void }).setFakeLocation(22.9972, -82.407);
    backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
      json([{ service_type: 'triciclo_basico', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }]),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 24,500 CUP'));

    expect(screenText()).toContain('Tarifa mínima de zona: Aeropuerto José Martí');
    expect(screenText()).not.toContain('Se aplicó tarifa mínima');
    const zoneCalls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_zone_fare_minimums'));
    expect(zoneCalls.length).toBeGreaterThanOrEqual(1);
    expect(zoneCalls[0]!.body).toMatchObject({ p_pickup_lat: 22.9972, p_pickup_lng: -82.407 });

    await press(getButton('Solicitar viaje Triciclo · 24,500 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({ service_type: 'triciclo_basico', estimated_fare_cup: 24500 });
  }, 30000);
});
