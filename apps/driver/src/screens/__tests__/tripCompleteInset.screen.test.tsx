// ============================================================
// The trip-complete sheet stops under the floating header (TG-96 point 12, TG-78).
//
// The floating header (logo, status, bell) stays on screen when the trip is completed. The trip
// sheet already stopped under it (topInset, #1457); the summary's sheet did not, so at its highest
// height the earnings went under the header. Both sheets now stop at the same line.
// ============================================================

import type { Ride } from '@tricigo/types';
import { Dimensions } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@/hooks/useDriverRide', () => ({
  useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }),
}));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));
// A phone with a status bar: the sheet has to add it to the header, not stop at the header alone.
const { SAFE_TOP } = vi.hoisted(() => ({ SAFE_TOP: 24 }));
vi.mock('react-native-safe-area-context', async (importOriginal) => {
  const real = await importOriginal<typeof import('react-native-safe-area-context')>();
  return { ...real, useSafeAreaInsets: () => ({ top: SAFE_TOP, bottom: 0, left: 0, right: 0 }) };
});

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { useDriverRideStore } from '@/stores/ride.store';
import { TRIP_HEADER_H, tripSheetMapTopInset, tripSheetTopInset } from '@/utils/tripSheet';

function TripComplete() {
  return <TripCompleteView />;
}

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
});

describe('driver trip complete: the sheet and the header', () => {
  it('stops under the floating header and the map band, at the same line as the trip sheet', async () => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 1 });
    useDriverRideStore.setState({
      activeTrip: {
        id: '00000000-0000-4000-8000-00000000a101',
        status: 'completed',
        service_type: 'moto_standard',
        estimated_fare_cup: 4071,
        final_fare_cup: 4071,
        payment_method: 'cash',
        actual_distance_m: 5200,
        actual_duration_s: 900,
        tip_amount: 0,
        wait_time_minutes: 0,
        wait_time_charge_cup: 0,
        excess_distance_uncharged_m: 0,
      } as Ride,
    });
    await renderScreen(TripComplete);
    await waitFor(() => expect(screenText()).toContain(tr('trip.trip_completed', { ns: 'driver' })));

    const sheet = document.querySelector('[data-testid="bottom-sheet"]');
    expect(sheet).not.toBeNull();
    // The line is the status bar plus the header, and 96 px of map below them so the camera's
    // center stays in view with the summary fully up (TG-108): 24 + 60 + 96.
    expect(sheet!.getAttribute('data-top-inset')).toBe(String(SAFE_TOP + TRIP_HEADER_H + 96));
    expect(tripSheetMapTopInset({ windowH: 800, topInset: tripSheetTopInset(SAFE_TOP) })).toBe(SAFE_TOP + TRIP_HEADER_H + 96);
    expect(tripSheetTopInset(0)).toBe(TRIP_HEADER_H);
    expect(tripSheetTopInset(24)).toBe(24 + TRIP_HEADER_H);
  });
});
