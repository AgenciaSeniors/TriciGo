// ============================================================
// Driver Ganancias tab (app/(tabs)/earnings.tsx): tips in the main figure.
//
// The trend compared a figure without tips against a previous period with
// them, and the goal card right below counted them: the same trip read 4,250
// at the top and 4,750 in the goal. A tip goes to the driver whole (add_tip).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import EarningsScreen from '../../../app/(tabs)/earnings';

// react-native-svg is native code. The day view, which this file opens, has no bar chart.
vi.mock('@/components/EarningsBarChart', () => ({ EarningsBarChart: () => null }));

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const PROFILE = 'p0000000-0000-4000-8000-000000000001';

/** A 5,000 CUP trip that paid 750 of commission and got a 500 tip: 4,750 for the driver. */
function trip(id: string, completedAt: string) {
  return {
    id, status: 'completed', created_at: completedAt, completed_at: completedAt,
    final_fare_cup: 5000, estimated_fare_cup: 5000, final_fare_trc: 5000, tip_amount: 500,
    actual_distance_m: 4000, actual_duration_s: 1800, service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
    pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1437, dropoff_lng: -82.3816,
    ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 750 }],
  };
}

let backend: FakeSupabase;

/** The screen reads the period on screen first, and the one before it last. */
const isTripRead = (req: FakeRequest) => req.method === 'GET' && req.path.startsWith('/rest/v1/rides') && req.path.includes('completed_at=gte.');

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  let reads = 0;
  backend.onPath('/rest/v1/rides', (req) => {
    if (!isTripRead(req)) return emptyRestResponse(req);
    reads += 1;
    return restRowsResponse(req, [trip(`t${reads}`, new Date().toISOString())]);
  });
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER, total_rides_completed: 2 } as never });
});

describe('driver Ganancias: the main figure', () => {
  it('counts the tip, and two equal periods give a 0% trend', async () => {
    await renderScreen(EarningsScreen);

    await waitFor(() => expect(screenText()).toContain('vs período anterior'));
    expect(screenText()).toContain('4,750');
    // The same trip without its tip: what the main figure said.
    expect(screenText()).not.toContain('4,250');
    expect(screenText()).toMatch(/(^|[^\d])0% vs período anterior/);
  });
});
