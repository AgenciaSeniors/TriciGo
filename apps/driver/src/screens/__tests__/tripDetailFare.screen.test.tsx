// ============================================================
// Driver app: the fare lines of a trip's detail (app/trip/[id].tsx), TG-332.
//
// A ride charged 3,040 CUP showed "Tarifa base 0 / Distancia 1,565 / Tiempo 0":
// the screen rebuilt each line from the snapshot's rates, but the charge is the
// price agreed at request time (strict pricing parity) plus the waiting charge,
// so the lines never added up. Now every amount shown is one the ride has and
// they add up; distance and time are shown without an amount.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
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

const RIDE_ID = '33200000-0000-4000-8000-000000000001';

const RIDE = {
  id: RIDE_ID,
  customer_id: '22222222-2222-4222-8222-222222222222',
  driver_id: '55555555-5555-4555-8555-555555555555',
  status: 'completed',
  ride_mode: 'passenger',
  service_type: 'moto_standard',
  payment_method: 'cash',
  pickup_address: 'El Capitolio',
  dropoff_address: '23 y 12, Vedado',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1418,
  dropoff_lng: -82.3806,
  estimated_fare_cup: 2900,
  final_fare_cup: 3040,
  final_fare_trc: 3040,
  wait_time_charge_cup: 140,
  discount_amount_cup: 0,
  surge_multiplier: 1,
  estimated_distance_m: 6600,
  actual_distance_m: 6600,
  estimated_duration_s: 1500,
  actual_duration_s: 1500,
  tip_amount: 100,
  created_at: '2026-12-10T15:00:00Z',
  accepted_at: '2026-12-10T15:01:00Z',
  pickup_at: '2026-12-10T15:08:00Z',
  completed_at: '2026-12-10T15:33:00Z',
  canceled_at: null,
  share_token: null,
  vehicle_id: null,
};

// The snapshot's rates are the ones that used to be multiplied: 6.6 km x 237 = 1,564.
const SNAPSHOT = {
  ride_id: RIDE_ID,
  snapshot_type: 'final',
  base_fare: 0,
  per_km_rate: 237,
  per_minute_rate: 0,
  commission_rate: 0.15,
  commission_amount: 456,
  subtotal: 2900,
  total: 2900,
  created_at: '2026-12-10T15:33:00Z',
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
  backend.onPath('/rest/v1/ride_pricing_snapshots', (req) => restRowsResponse(req, [SNAPSHOT]));
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

/**
 * The amount shown next to a label (the label's row holds exactly two texts). Only the first amount
 * of the text counts: the commission is followed by its TriciCoin equivalent (TG-81).
 */
function amountOf(label: string): number {
  const row = getByText(label).parentElement!;
  const texts = Array.from(row.children).map((el) => el.textContent ?? '');
  expect(texts).toHaveLength(2);
  const first = (texts[1] ?? '').match(/-?\d[\d.,]*/);
  expect(first).not.toBeNull();
  return Number(first![0].replace(/[^0-9-]/g, ''));
}

describe('trip detail fare lines (TG-332)', { timeout: 30_000 }, () => {
  it('shows lines that add up to the 3,040 total', async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.trip_fare', { ns: 'driver' })));

    const tripFare = amountOf(tr('trip.trip_fare', { ns: 'driver' }));
    const wait = amountOf(tr('trip.wait_charge', { ns: 'driver' }));
    const total = amountOf(tr('trip.total_fare', { ns: 'driver' }));
    const commission = amountOf(tr('trip.platform_commission_pct', { ns: 'driver', pct: 15 }));
    const tip = amountOf(tr('trip.tip', { ns: 'driver' }));
    const keep = amountOf(tr('trip.you_keep', { ns: 'driver' }));

    expect(tripFare).toBe(2900);
    expect(wait).toBe(140);
    expect(total).toBe(3040);
    expect(tripFare + wait).toBe(total);
    expect(commission).toBe(-456);
    expect(tip).toBe(100);
    expect(total + commission + tip).toBe(keep);
    expect(keep).toBe(2684);

    // The per-rate lines are gone: no "Tarifa base", no 1,564 / 1,565 amount.
    const text = screenText();
    expect(text).not.toContain(tr('trip.base_fare', { ns: 'driver' }));
    expect(text).not.toContain(formatCUP(1564));
    expect(text).not.toContain(formatCUP(1565));
  });

  it('shows distance and time as information, without an amount', async () => {
    setSearchParams({ id: RIDE_ID });
    await renderScreen(TripDetailScreen);
    await waitFor(() => getByText(tr('trip.distance_time', { ns: 'driver' })));

    const row = getByText(tr('trip.distance_time', { ns: 'driver' })).parentElement!;
    expect(row.textContent).toBe(
      tr('trip.distance_time', { ns: 'driver' }) + tr('trip.distance_time_value', { ns: 'driver', km: '6.6', min: 25 }),
    );
    expect(row.textContent).not.toMatch(/CUP|\$/);
  });
});
