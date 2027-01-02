// ============================================================
// TG-109: the Earnings screen's headline says the same net as its daily bars,
// the "Hoy" card and the previous period: the fare less the commission, plus
// the tip and the promotion subsidy the server paid. It summed fare − commission
// only, so on a day with a promo ride the headline disagreed with its own bars.
//
// The real screen against the fake backend: the trips come from PostgREST and
// the subsidy from the ledger, like on the phone.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAllByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { formatCUP } from '@tricigo/utils';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';

// Charts and heat maps are drawings the test cannot read.
vi.mock('@/components/EarningsBarChart', () => ({ EarningsBarChart: () => null }));
vi.mock('@/components/HourlyHeatmap', () => ({ HourlyHeatmap: () => null }));
vi.mock('@/components/EarningsByZoneChart', () => ({ EarningsByZoneChart: () => null }));

import EarningsScreen from '../../../app/(tabs)/earnings';

const DRIVER_USER = 'd1090000-0000-4000-8000-000000000001';
const DRIVER_PROFILE = 'dp109000-0000-4000-8000-000000000001';

const now = new Date();
const PROMO_TRIP = {
  id: 'a1090000-0000-4000-8000-000000000001',
  status: 'completed',
  created_at: now.toISOString(),
  completed_at: now.toISOString(),
  // A 2,600 ride with a 650 promo: the rider paid 1,950 and the commission was 293.
  final_fare_cup: 1950,
  estimated_fare_cup: 2600,
  final_fare_trc: 1950,
  tip_amount: 100,
  discount_amount_cup: 650,
  shared_ride_discount_cup: 0,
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
  ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 293 }],
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', () => json([PROMO_TRIP]));
  backend.onPath('/rest/v1/ledger_transactions', () =>
    json([{ idempotency_key: `promo_subsidy:${PROMO_TRIP.id}`, ledger_entries: [{ amount: 553 }] }]),
  );
  await backend.signIn({ id: DRIVER_USER });
  useAuthStore.setState({ user: { id: DRIVER_USER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: DRIVER_PROFILE, user_id: DRIVER_USER } as never });
});

describe('the Earnings headline (TG-109)', () => {
  it('adds the tip and the subsidy the server paid, like the bars and "Hoy"', async () => {
    await renderScreen(EarningsScreen);
    // 1,950 − 293 + 100 tip + 553 subsidy.
    await waitFor(() => expect(screenText()).toContain(formatCUP(1950 - 293 + 100 + 553)));
    expect(screenText()).not.toContain(formatCUP(1950 - 293));
    // The breakdown under the headline (TG-111) adds up to it: the subsidy has its own line.
    expect(screenText()).toContain(tr('trip.promo_subsidy', { ns: 'driver' }));
    expect(screenText()).toContain(`+${formatCUP(553)}`);
  }, 30000);

  // At 360 dp the subsidy's name and amount do not fit on one line, and "+553 CUP" broke in two.
  it('never breaks an amount: the name is what takes a second line', async () => {
    await renderScreen(EarningsScreen);
    const name = tr('trip.promo_subsidy', { ns: 'driver' });
    await waitFor(() => expect(screenText()).toContain(name));
    const [label] = queryAllByText(name);
    const row = label!.parentElement!;
    const amount = row.lastElementChild as HTMLElement;
    expect(amount.textContent).toBe(`+${formatCUP(553)}`);
    expect(getComputedStyle(amount).flexShrink).toBe('0');
    expect(getComputedStyle(label!).flexShrink).toBe('1');
    // With large text neither the name's longest word nor the amount fit side by side: the whole
    // amount goes below, on the right.
    expect(getComputedStyle(row).flexWrap).toBe('wrap');
    expect(getComputedStyle(amount).marginLeft).toBe('auto');
  }, 30000);
});

it('the same as the period before is neither up nor down', async () => {
  // Every read of rides answers the same trip: this period and the one before earned the same.
  await renderScreen(EarningsScreen);
  const same = `0% ${tr('earnings.vs_prev_period', { ns: 'driver' })}`;
  await waitFor(() => expect(screenText()).toContain(same));
  expect(screenText()).toContain('→');
  expect(screenText()).not.toMatch(/[↑↓]/);
});
