// ============================================================
// TG-8 cycle 2, TG8-08: on Expo-web the trip summary replaces the trip panel with the
// same ride id. The map read the old panel's height (or a guess) and left the Mapbox
// logo under the summary. The summary now reports its own panel, and a measure of a
// sheet that is gone is dropped.
// ============================================================

import { act } from 'react';
import { Dimensions, Platform } from 'react-native';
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
import { MAP_ORNAMENT_HEIGHT, placeMapOrnaments } from '@tricigo/utils';
import { tripSheetTopInset } from '@/utils/tripSheet';

const RIDE = '33333333-3333-4333-8333-333333333333';
const MAP = { height: 800 };
const os = Platform.OS;

beforeEach(() => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  useTripSheetStore.setState({ rideId: null, sheet: 'trip', place: null });
});
afterEach(() => { (Platform as { OS: string }).OS = os; vi.restoreAllMocks(); });

describe('measuredTripSheet', () => {
  it('drops the trip panel once the summary replaced it, with the same ride', () => {
    useTripSheetStore.getState().setPlace(RIDE, { px: 360 });
    const s = useTripSheetStore.getState();
    expect(measuredTripSheet(s, RIDE, 'trip', MAP)).toBe(360);
    expect(measuredTripSheet(s, RIDE, 'complete', MAP)).toBeNull();
    expect(measuredTripSheet(s, 'another', 'trip', MAP)).toBeNull();
    useTripSheetStore.getState().setPlace(RIDE, { px: 540 }, 'complete');
    expect(measuredTripSheet(useTripSheetStore.getState(), RIDE, 'complete', MAP)).toBe(540);
  });

  it('is worked out with the map of now: a window that changes and leaves the sheet as it was moves it', () => {
    const { setPlace } = useTripSheetStore.getState();
    const cover = (height: number, screenHeight?: number) => measuredTripSheet(useTripSheetStore.getState(), RIDE, 'trip', { height, screenHeight });
    setPlace(RIDE, { top: 460 });
    expect([cover(800), cover(640), cover(400)]).toEqual([340, 180, 0]);
    // The web says its height, from the bottom of a screen that may end over the tab bar.
    setPlace(RIDE, { px: 340 });
    expect([cover(800, 736), cover(800, 800), cover(640, 640)]).toEqual([404, 340, 340]);
  });
});

describe('the summary panel on the web', () => {
  it('reports its height as the sheet that covers the map now', async () => {
    (Platform as { OS: string }).OS = 'web';
    useTripSheetStore.getState().setPlace(RIDE, { px: 360 });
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
    expect(measuredTripSheet(s, RIDE, 'complete', MAP)).toBe(540);
    expect(measuredTripSheet(s, RIDE, 'trip', MAP)).toBeNull();
  });

  // TG8-08 round 2: 800 and 480 px windows with the tab bar back (64 px) once the trip is done.
  // The summary panel stops under the header and the logo's strip; its content scrolls.
  it.each([[800, 64], [480, 64], [800, 0], [480, 0]])('on a %d px window with a %d px tab bar the panel leaves the strip', async (windowH, tabBar) => {
    (Platform as { OS: string }).OS = 'web';
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: windowH, scale: 1, fontScale: 1 });
    const mapH = windowH - tabBar;
    useDriverRideStore.setState({
      activeTrip: {
        id: RIDE, customer_id: '44444444-4444-4444-8444-444444444444', status: 'completed',
        service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
        estimated_fare_cup: 2600, final_fare_cup: 2600, actual_duration_s: 720, tip_amount: 1,
      } as Ride,
    } as never);
    await renderScreen(() => <DriverTripView webScreenHeight={mapH} />);
    const panel = document.querySelector('[data-testid="sheet-web-panel"]') as HTMLElement;
    expect(getComputedStyle(panel).maxHeight).toMatch(/px$/);
    const max = Number.parseFloat(getComputedStyle(panel).maxHeight);
    expect(Number.isFinite(max)).toBe(true);
    expect(max).toBeLessThanOrEqual(mapH * 0.85);
    // The content fills the panel up to its maximum: that is what the map reads.
    await act(async () => { await layoutView(panel, { y: mapH - max, height: max }); });
    // From the bottom of the window: the map goes on under the tab bar.
    const sheet = measuredTripSheet(useTripSheetStore.getState(), RIDE, 'complete', { height: windowH, screenHeight: mapH })!;
    expect(sheet).toBe(max + tabBar);
    const header = tripSheetTopInset(0);
    const b = placeMapOrnaments({ mapHeight: windowH, top: header, bottom: sheet });
    expect(windowH - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(header);
    expect(windowH - b).toBeLessThanOrEqual(mapH - max);
  });
});

// TG8-C3-06 (cross-review tg8-map-attribution-c3): the active trip's web panel had no cap: at
// 480 px with a 408 px panel the logo's corner sat under the header. It takes the summary's
// rule now, with the measured header, and keeps master's 85 % when its pinned action and one
// row would not fit under the cap.
describe('the active trip panel on the web', () => {
  const trip = (status: string) => ({
    id: RIDE, customer_id: '44444444-4444-4444-8444-444444444444', status,
    service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
    estimated_fare_cup: 2600, pickup_address: 'Calle 23', dropoff_address: 'Calle 12',
  } as unknown as Ride);

  it.each([[390, 50], [480, 50], [568, 50], [480, 76]])('on a %d px map with the header to %d px the panel leaves the strip', async (mapH, header) => {
    (Platform as { OS: string }).OS = 'web';
    useDriverRideStore.setState({ activeTrip: trip('in_progress') } as never);
    await renderScreen(() => <DriverTripView webScreenHeight={mapH} webTopCover={header} />);
    const panel = document.querySelector('[data-testid="sheet-web-panel"]') as HTMLElement;
    const max = Number.parseFloat(getComputedStyle(panel).maxHeight);
    expect(getComputedStyle(panel).maxHeight).toMatch(/px$/);
    const top = Math.max(tripSheetTopInset(0), header);
    // The panel at its tallest.
    const b = placeMapOrnaments({ mapHeight: mapH, top, bottom: max });
    expect(mapH - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(top);
    expect(mapH - b).toBeLessThanOrEqual(mapH - max);
    // The content scrolls in its own region above the pinned action.
    expect(document.querySelector('[data-testid="sheet-web-content"]')).not.toBeNull();
  });

  it('too short for the pinned action and a row under the cap: master’s 85 %', async () => {
    (Platform as { OS: string }).OS = 'web';
    useDriverRideStore.setState({ activeTrip: trip('in_progress') } as never);
    await renderScreen(() => <DriverTripView webScreenHeight={200} webTopCover={50} />);
    // The pinned action as measured: 72 px.
    await act(async () => { await layoutView(document.querySelector('[data-testid="sheet-footer"]')!, { y: 128, height: 72 }); });
    const panel = document.querySelector('[data-testid="sheet-web-panel"]') as HTMLElement;
    expect(getComputedStyle(panel).maxHeight).toBe('85%');
  });
});
