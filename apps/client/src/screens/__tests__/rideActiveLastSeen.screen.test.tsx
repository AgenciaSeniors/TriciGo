// ============================================================
// The rider's active ride, reopened with the driver's position the app had
// kept on the phone (TG-92).
//
// The line under the map put "ahora", always in Spanish, inside
// "Visto hace {{time}}": "Visto hace ahora", and in English "Seen ahora ago".
// The line shows only while that position is under a minute old (past that,
// "Posición desactualizada" takes its place), so it says "a moment ago".
//
// RideActiveView renders for real against a fake backend. The map, the
// driver's position, the routes and the Mapbox ETA are replaced, as in
// rideActive.screen.test.tsx.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { i18n } from '@tricigo/i18n';
import type { GeoPoint } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

const LAT = 23.1357;
const PICKUP: GeoPoint = { latitude: LAT, longitude: -82.3597 };
const DROPOFF: GeoPoint = { latitude: LAT, longitude: -82.3147 };

// When the app kept the driver's position on the phone. The position itself is
// fixed in the mock below (vi.mock runs before this file's constants exist).
const kept = vi.hoisted(() => ({ at: 0 }));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: () => createElement('div', { 'data-testid': 'ride-map' }),
}));

vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({
    position: { latitude: 23.1357, longitude: -82.3575 },
    isCached: true,
    cachedAt: kept.at,
    isStale: false,
  }),
  useDriverPosition: () => ({ latitude: 23.1357, longitude: -82.3575 }),
}));

vi.mock('@/hooks/useRoutePolyline', () => ({
  useRoutePolyline: () => ({ coordinates: null, distanceM: null, durationS: null, stops: [] }),
}));

vi.mock('@/hooks/useDriverToPickupRoute', () => ({
  useLiveDriverRoute: () => null,
  useDriverToPickupRoute: () => null,
}));

vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async () => ({ durationMinutes: 2, distanceKm: 0.4 }),
}));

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

function ride(status: string) {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    customer_id: RIDER.id,
    driver_id: '55555555-5555-4555-8555-555555555555',
    service_type: 'moto_standard',
    status,
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    pickup_address: 'El Capitolio, Prado',
    dropoff_location: DROPOFF,
    dropoff_address: 'Hotel Nacional, Calle O',
    estimated_fare_cup: 1544,
    estimated_distance_m: 4_606,
    estimated_duration_s: 12 * 60,
    final_fare_cup: null,
    actual_distance_m: null,
    actual_duration_s: null,
    scheduled_at: null,
    is_scheduled: false,
    accepted_at: new Date().toISOString(),
    driver_arrived_at: null,
    pickup_at: null,
    arrived_at_destination_at: null,
    completed_at: null,
    canceled_at: null,
    canceled_by: null,
    cancellation_reason: null,
    cancellation_reason_code: null,
    cancellation_fee_cup: 0,
    cancellation_fee_trc: 0,
    share_token: null,
    created_at: new Date().toISOString(),
  };
}

function withDriver(status: string) {
  return {
    ...ride(status),
    driver_user_id: '66666666-6666-4666-8666-666666666666',
    driver_name: 'QA Moto',
    driver_avatar_url: null,
    driver_rating: 4,
    driver_phone: '+5350000002',
    driver_masked_phone: null,
    driver_total_rides: 9,
    vehicle_make: 'Suzuki',
    vehicle_model: 'GN125',
    vehicle_color: 'Negro',
    vehicle_plate: 'QA-0141',
    vehicle_photo_url: null,
    vehicle_year: 2022,
    vehicle_type: 'moto',
  };
}

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe.each([
  { lng: 'es', text: 'Visto hace un momento' },
  { lng: 'en', text: 'Seen a moment ago' },
  { lng: 'pt', text: 'Visto há um momento' },
])('the kept position of the driver in $lng', ({ lng, text }) => {
  it('says it was seen a moment ago, in that language', async () => {
    await i18n.changeLanguage(lng);
    kept.at = Date.now() - 20_000;
    useRideStore.getState().setActiveRide(ride('accepted') as never);
    useRideStore.getState().setRideWithDriver(withDriver('accepted') as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    await waitFor(() => expect(screenText()).toContain(text), 3000);
    expect(screenText()).not.toMatch(/\bahora\b/);
  }, 15_000);
});
