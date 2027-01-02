// ============================================================
// Driver app: the dates at the bottom of a trip's detail (app/trip/[id].tsx), TG-102.
//
// They were `toLocaleString('es-CU', { timeZone })` with no field options, so the driver
// read "9/12/2026, 11:50:00 p.m.": a numeric date with seconds. The rider's detail
// (apps/client/app/ride/[id].tsx) shows the same instants as "9 dic 2026, 23:50"
// with formatTimestamp(…, 'absolute'); the driver's now does too.
//
// The phone is set to a time zone that is not Cuba's (ahead of it and behind it) and
// the trip happens around midnight in Cuba, where the phone's day is another one.
// Everything below the screen is real (rideService, the services it calls) against a
// fake backend over HTTP; only the Mapbox map is replaced.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDeviceTimeZone } from '@tricigo/screen-test/timeZone';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import TripDetailScreen from '../../../app/trip/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));

const DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Conductor Prueba',
  role: 'driver',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '10200000-0000-4000-8000-000000000001';
const DRIVER_PROFILE_ID = '55555555-5555-4555-8555-555555555555';

// Cuba is at UTC−4 until November 2027 (cubaTimeZone): 03:50 UTC on 10 Dec is 23:50 on 9 Dec.
const COMPLETED = {
  id: RIDE_ID,
  customer_id: '22222222-2222-4222-8222-222222222222',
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
  tip_amount: 0,
  created_at: '2026-12-10T03:50:00Z', // Cuba 9 Dec 23:50
  accepted_at: '2026-12-10T03:52:30Z', // Cuba 9 Dec 23:52
  pickup_at: '2026-12-10T04:01:00Z',
  completed_at: '2026-12-10T04:15:45Z', // Cuba 10 Dec 00:15
  canceled_at: null,
  share_token: null,
  vehicle_id: null,
};

// Canceled two minutes before the new year in Cuba: in Tokyo it is already 2027.
const CANCELED = {
  ...COMPLETED,
  status: 'canceled',
  final_fare_cup: null,
  final_fare_trc: null,
  created_at: '2027-01-01T03:55:00Z', // Cuba 31 Dec 2026 23:55
  accepted_at: null,
  pickup_at: null,
  completed_at: null,
  canceled_at: '2027-01-01T03:58:10Z', // Cuba 31 Dec 2026 23:58
};

const PHONE_ZONES = ['Asia/Tokyo', 'America/Los_Angeles'];

let backend: FakeSupabase;
let ride: Record<string, unknown>;
const originalTz = process.env.TZ;

beforeEach(async () => {
  ride = COMPLETED;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride]));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

async function openDetail() {
  setSearchParams({ id: RIDE_ID });
  await renderScreen(TripDetailScreen);
  await waitFor(() => getByText('Creado'));
}

describe('trip payment method', { timeout: 30_000 }, () => {
  it.each([
    ['mixed', 'rider:payment.mixed'],
    ['cash', 'driver:trip.cash'],
    ['tricicoin', 'driver:trip.tricicoin'],
  ])('shows the %s payment label in the detail and in accessibility', async (method, key) => {
    ride = { ...COMPLETED, payment_method: method };
    await openDetail();

    const label = tr(key);
    const accessibilityLabel = tr('a11y.stat_payment', { value: label });
    const payment = Array.from(document.querySelectorAll('[aria-label]'))
      .find((element) => element.getAttribute('aria-label') === accessibilityLabel);
    expect(payment?.textContent).toBe(`${tr('trip.payment', { ns: 'driver' })}${label}`);
  });
});

describe.each(PHONE_ZONES)('trip dates with the phone in %s', (zone) => {
  beforeEach(() => {
    setDeviceTimeZone(zone);
  });

  it('reads like the rider’s detail, on the Cuba day, without seconds', async () => {
    await openDetail();

    const text = screenText();
    expect(text).toContain('Creado9 dic 2026, 23:50');
    expect(text).toContain('Aceptado9 dic 2026, 23:52');
    expect(text).toContain('Completado10 dic 2026, 00:15');
    // No numeric date, no seconds, no a.m./p.m. clock.
    expect(text).not.toMatch(/\d{1,2}\/\d{1,2}\/\d{4}/);
    expect(text).not.toMatch(/\d{1,2}:\d{2}:\d{2}/);
    expect(text).not.toMatch(/[ap]\.\s?m\./);
  }, 30000);

  it('keeps a cancellation just before midnight on 31 Dec in 2026', async () => {
    ride = CANCELED;
    await openDetail();

    const text = screenText();
    expect(text).toContain('Creado31 dic 2026, 23:55');
    expect(text).toContain('Cancelado31 dic 2026, 23:58');
    expect(text).not.toMatch(/\d{1,2}:\d{2}:\d{2}/);
  }, 30000);
});
