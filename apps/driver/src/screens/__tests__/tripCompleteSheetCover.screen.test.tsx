// ============================================================
// TG-8 cycle 2, TG8-08: on Expo-web the trip summary replaces the trip panel with the
// same ride id. The map read the old panel's height (or a guess) and left the Mapbox
// logo under the summary. The summary now reports its own panel, and a measure of a
// sheet that is gone is dropped.
// ============================================================

import { act } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { emptyRestResponse, installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';

installFakeLayout();

vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));

import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { measuredTripSheet, useTripSheetStore } from '@/stores/tripSheet.store';

const RIDE = '33333333-3333-4333-8333-333333333333';
const os = Platform.OS;

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useTripSheetStore.setState({ rideId: null, sheet: 'trip', height: 0 });
});
afterEach(() => { (Platform as { OS: string }).OS = os; });

describe('measuredTripSheet', () => {
  it('drops the trip panel once the summary replaced it, with the same ride', () => {
    useTripSheetStore.getState().setHeight(RIDE, 360);
    const s = useTripSheetStore.getState();
    expect(measuredTripSheet(s, RIDE, 'trip')).toBe(360);
    expect(measuredTripSheet(s, RIDE, 'complete')).toBeNull();
    expect(measuredTripSheet(s, 'another', 'trip')).toBeNull();
    useTripSheetStore.getState().setHeight(RIDE, 540, 'complete');
    expect(measuredTripSheet(useTripSheetStore.getState(), RIDE, 'complete')).toBe(540);
  });
});

describe('the summary panel on the web', () => {
  it('reports its height as the sheet that covers the map now', async () => {
    (Platform as { OS: string }).OS = 'web';
    useTripSheetStore.getState().setHeight(RIDE, 360);
    useDriverRideStore.setState({
      activeTrip: {
        id: RIDE, customer_id: '44444444-4444-4444-8444-444444444444', status: 'completed',
        service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
        estimated_fare_cup: 2600, final_fare_cup: 2600, actual_duration_s: 720, tip_amount: 1,
      } as Ride,
    } as never);
    await renderScreen(DriverTripView);
    const panel = document.querySelector('[data-testid="sheet-web-panel"]')!;
    expect(panel).not.toBeNull();
    await act(async () => { await layoutView(panel, { y: 260, height: 540 }); });
    const s = useTripSheetStore.getState();
    expect(measuredTripSheet(s, RIDE, 'complete')).toBe(540);
    expect(measuredTripSheet(s, RIDE, 'trip')).toBeNull();
  });
});
