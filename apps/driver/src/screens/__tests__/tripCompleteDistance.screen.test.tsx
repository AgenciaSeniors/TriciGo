// ============================================================
// The summary of a finished trip never says "0.0 km" (TG-96 point 10).
//
// actual_distance_m is 0 or empty when no GPS point reached the server. The
// line then shows the estimate, said to be one, or leaves the distance out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';

async function summary(distances: Partial<Ride>): Promise<string> {
  useDriverRideStore.setState({
    activeTrip: {
      id: '33333333-3333-4333-8333-333333333333',
      customer_id: '44444444-4444-4444-8444-444444444444',
      status: 'completed',
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      ride_mode: 'passenger',
      estimated_fare_cup: 2600,
      final_fare_cup: 2600,
      actual_duration_s: 720,
      tip_amount: 1,
      ...distances,
    } as Ride,
  } as never);
  await renderScreen(TripCompleteView);
  return screenText();
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('trip summary: the distance', () => {
  const estimate = () => tr('trip.distance_estimated', { ns: 'driver', km: '2.5' });

  it('shows the measured distance as before', async () => {
    const text = await summary({ actual_distance_m: 3100, estimated_distance_m: 2500 });
    expect(text).toContain('3.1 km · 12 min');
    expect(text).not.toContain(estimate());
  });

  it.each([0, null])('with %s metres measured it shows the estimate and says so', async (measured) => {
    const text = await summary({ actual_distance_m: measured, estimated_distance_m: 2500 });
    expect(text).toContain(`${estimate()} · 12 min`);
    expect(text).not.toContain('0.0 km');
  });

  it('with neither, it leaves the distance out', async () => {
    const text = await summary({ actual_distance_m: 0, estimated_distance_m: 0 });
    // TG-109: the fare is said once, in the money block, so the line is the duration alone, with
    // no separator left over.
    const line = [...document.querySelectorAll('*')].find((el) => el.textContent?.trim() === '12 min');
    expect(line).toBeTruthy();
    expect(text).not.toContain('· 12 min');
    expect(text).not.toMatch(/\d km/);
  });
});
