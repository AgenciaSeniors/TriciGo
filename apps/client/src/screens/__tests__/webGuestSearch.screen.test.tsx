// ============================================================
// Expo Web home with two rides (TG-10 review v6, B1 and B2).
//
// With guest rides on, the form can hold a booking while another ride searches,
// and a booking whose answer was lost comes back as the ride the server kept.
// The search panel must show the ride its cancel button cancels, and a ride that
// came back finished must open where it is, never on the search.
//
// The real screen, store and ride service against a fake backend. The map and
// the address search are stubs: each field is one button that picks its place.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { Ride } from '@tricigo/types';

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
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
  per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const REQUEST = /^Solicitar .+ · /;
const phone = Platform.OS;
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: true });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  (Platform as { OS: string }).OS = phone;
  useRideStore.setState({ guestRidesEnabled: false });
});

/** Home → the trip of the form, priced. Returns the request button. */
async function priceTheForm() {
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  return waitFor(() => {
    const button = getButton(REQUEST);
    expect(isDisabled(button)).toBe(false);
    return button;
  }, 15000);
}

describe('Expo Web home with two rides (TG-10)', () => {
  it('the search panel shows the ride on screen, not the booking paused in the form (review v6, B1)', async () => {
    await priceTheForm();
    const other = {
      id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id, status: 'searching',
      service_type: 'moto_standard', payment_method: 'cash', ride_mode: 'passenger',
      pickup_address: 'Parque Central, Habana Vieja', dropoff_address: 'Playa Santa María del Mar',
      pickup_location: { latitude: 23.1371, longitude: -82.3586 },
      dropoff_location: { latitude: 23.1796, longitude: -82.2105 },
      estimated_fare_cup: 3170, estimated_distance_m: 21500, estimated_duration_s: 1800,
      created_at: new Date().toISOString(),
    } as Ride;
    await act(async () => {
      useRideStore.getState().setActiveRide(other);
      useRideStore.getState().setFlowStep('searching');
    });

    await waitFor(() => expect(screenText()).toContain('Playa Santa María del Mar'));
    expect(screenText()).toContain('Parque Central, Habana Vieja');
    expect(screenText()).toContain(`${(3170).toLocaleString('es-CU')} CUP`);
    expect(screenText()).toContain('21.5 km');
    expect(screenText()).toContain('~30 min');
    // The form's trip stays paused: nothing of it is on the panel.
    expect(screenText()).not.toContain('Terminal 3, Aeropuerto José Martí');
    expect(screenText()).not.toContain('Calle O esq. 21, Vedado');
  }, 30000);

  it.each(['completed', 'canceled'] as const)(
    'a lost answer that brings back a %s ride never opens the search (review v6, B2)',
    async (status) => {
      let saved: Record<string, unknown> | null = null;
      backend.onPath('/rest/v1/rides', (req) => {
        if (req.method === 'POST') {
          const body = req.body as Record<string, unknown>;
          // The server commits the ride and the answer is lost; when the app reads it back, it has ended.
          saved = {
            ...body, customer_id: RIDER.id, status, ride_mode: 'passenger',
            pickup_lat: PLACES.Origen.latitude, pickup_lng: PLACES.Origen.longitude,
            dropoff_lat: PLACES.Destino.latitude, dropoff_lng: PLACES.Destino.longitude,
            created_at: new Date(Date.now() - 600_000).toISOString(), updated_at: new Date().toISOString(),
            ...(status === 'completed' ? { final_fare_cup: body.estimated_fare_cup, completed_at: new Date().toISOString() } : {}),
          };
          throw new TypeError('Network request failed');
        }
        if (saved && req.path.includes(`id=eq.${saved.id as string}`)) return restRowsResponse(req, [saved]);
        return emptyRestResponse(req);
      });

      // The service reads the ride it booked after the lost answer, and hands it back.
      await press(await priceTheForm());
      await waitFor(() => expect(saved).not.toBeNull(), 15000);

      const id = (saved as Record<string, unknown> | null)?.id as string;
      if (status === 'completed') {
        await waitFor(() => expect(useRideStore.getState().pendingReviewsById[id]).toBeDefined(), 15000);
        expect(useRideStore.getState().flowStep).toBe('completed');
      } else {
        await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull(), 15000);
        expect(useRideStore.getState().flowStep).toBe('idle');
      }
      expect(useRideStore.getState().activeRidesById[id]).toBeUndefined();
      expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(1);
    },
    30000,
  );

  it('a ride booked beside a guest ride, with the switch off, leaves no form to resume (review v6, R1)', async () => {
    const guest = {
      id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, status: 'searching',
      service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger', requester_rides_along: false,
      pickup_address: 'Parque Central, Habana Vieja', dropoff_address: 'Destino invitado',
      pickup_location: { latitude: 23.1371, longitude: -82.3586 },
      dropoff_location: { latitude: 23.1426, longitude: -82.381 },
      estimated_fare_cup: 1250, estimated_distance_m: 2500, estimated_duration_s: 600,
      created_at: new Date().toISOString(),
    } as Ride;
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), customer_id: RIDER.id, status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    // The switch is off; a guest ride is followed, and the rider opened a booking beside it.
    useRideStore.setState({ guestRidesEnabled: false, trackingRideSlots: true, activeRidesById: { [guest.id]: guest } });
    useRideStore.getState().setFlowStep('selecting');
    expect(useRideStore.getState().bookingStep).toBe('selecting');

    await press(await priceTheForm());
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'), 15000);
    expect(useRideStore.getState().bookingStep).toBeNull();
  }, 30000);
});
