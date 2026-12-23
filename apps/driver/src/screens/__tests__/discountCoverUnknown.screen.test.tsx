// ============================================================
// TG-109: when the ledger cannot be read, the driver's earnings leave out what
// TriciGo paid for a rider's discount. Those figures are not final, so they
// say so with "~": "Mis viajes" and Ganancias. (The "Hoy" and "Ayer" cards keep
// their last value instead: homeEarnings.test.tsx.)
//
// Fare 1,000 CUP, a promo of 200, commission 15 %: the rider paid 800, the
// commission was 120, and the server paid 170 for the discount. The close says
// 850; without the ledger the figure is 680, and it must not read as final.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { formatCUP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

vi.mock('expo-sharing', () => ({ shareAsync: vi.fn(), isAvailableAsync: vi.fn(() => Promise.resolve(false)) }));
vi.mock('@/components/EarningsBarChart', () => ({ EarningsBarChart: () => null }));
vi.mock('@/components/HourlyHeatmap', () => ({ HourlyHeatmap: () => null }));
vi.mock('@/components/EarningsByZoneChart', () => ({ EarningsByZoneChart: () => null }));

import TripsScreen from '../../../app/(tabs)/trips';
import EarningsScreen from '../../../app/(tabs)/earnings';

const DRIVER_USER = 'd1090000-0000-4000-8000-000000000002';
const DRIVER_PROFILE = 'dp109000-0000-4000-8000-000000000002';
const now = new Date().toISOString();

const PROMO_TRIP = {
  id: 'a1090000-0000-4000-8000-000000000011',
  status: 'completed',
  created_at: now,
  completed_at: now,
  final_fare_cup: 800,
  estimated_fare_cup: 1000,
  final_fare_trc: 800,
  tip_amount: 0,
  discount_amount_cup: 200,
  shared_ride_discount_cup: 0,
  promo_code_id: 'p1090000-0000-4000-8000-000000000011',
  partner_discount_cup: 0,
  actual_distance_m: 3000,
  actual_duration_s: 600,
  service_type: 'triciclo_basico',
  payment_method: 'cash',
  pickup_address: 'El Capitolio',
  dropoff_address: 'Hotel Nacional',
  pickup_lat: 23.1352,
  pickup_lng: -82.3597,
  dropoff_lat: 23.1437,
  dropoff_lng: -82.3816,
  ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 120 }],
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [PROMO_TRIP]));
  backend.onPath('/rest/v1/ledger_transactions', () => json({ message: 'timeout' }, { status: 503 }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await backend.signIn({ id: DRIVER_USER });
  useAuthStore.setState({ user: { id: DRIVER_USER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: DRIVER_PROFILE, user_id: DRIVER_USER } as never });
});

describe('the ledger could not be read (TG-109)', () => {
  it('"Mis viajes" says the trip\'s earnings with "~"', async () => {
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain(`~${formatCUP(680)}`));
  }, 30000);

  it('"Mis viajes" without "~" when the ledger answers', async () => {
    backend.onPath('/rest/v1/ledger_transactions', () =>
      json([{ idempotency_key: `promo_subsidy:${PROMO_TRIP.id}`, ledger_entries: [{ amount: 170 }] }]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(850)));
    expect(screenText()).not.toContain(`~${formatCUP(850)}`);
  }, 30000);

  it('Ganancias says its net with "~"', async () => {
    await renderScreen(EarningsScreen);
    await waitFor(() => expect(screenText()).toContain(`~${formatCUP(680)}`));
  }, 30000);
});
