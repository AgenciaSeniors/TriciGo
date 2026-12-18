// ============================================================
// The driver's trip-complete screen says how much of the fare was waiting
// (TG-36).
//
// calculate_wait_charge adds the waiting at the pickup to the fare and keeps it
// in rides.wait_time_charge_cup and wait_time_minutes. The screen showed only
// the total, so a driver who waited 45 minutes could not tell that the waiting
// was paid. It now shows "Incluye espera de N min" with the amount, under the
// total, and nothing when there was no charge.
// ============================================================

import type { Ride } from '@tricigo/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@/hooks/useDriverRide', () => ({
  useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }),
}));
// The rating and excess-distance sheets are other screens; this test is about the fare card.
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';

function TripComplete() {
  return <TripCompleteView />;
}

function completedTrip(fields: Partial<Ride>): Ride {
  return {
    id: '00000000-0000-4000-8000-00000000a001',
    status: 'completed',
    service_type: 'moto_standard',
    estimated_fare_cup: 4071,
    final_fare_cup: 6271,
    payment_method: 'cash',
    actual_distance_m: 16400,
    actual_duration_s: 1500,
    tip_amount: 0,
    wait_time_minutes: 0,
    wait_time_charge_cup: 0,
    excess_distance_uncharged_m: 0,
    ...fields,
  } as Ride;
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('driver trip complete: the waiting in the fare', () => {
  it('shows how many minutes of waiting the fare includes, and the amount', async () => {
    useDriverRideStore.setState({ activeTrip: completedTrip({ wait_time_minutes: 45, wait_time_charge_cup: 2200 }) });
    await renderScreen(TripComplete);

    await waitFor(() => expect(screenText()).toContain(tr('trip.wait_included', { ns: 'driver', minutes: 45 })));
    expect(tr('trip.wait_included', { ns: 'driver', minutes: 45 })).toBe('Incluye espera de 45 min');
    expect(screenText()).toMatch(/2[.,\s ]?200/);
  });

  it('shows nothing about waiting when there was no charge', async () => {
    useDriverRideStore.setState({ activeTrip: completedTrip({ final_fare_cup: 4071 }) });
    await renderScreen(TripComplete);

    await waitFor(() => expect(screenText()).toContain(tr('trip.trip_completed', { ns: 'driver' })));
    expect(screenText()).not.toContain('Incluye espera');
  });
});
