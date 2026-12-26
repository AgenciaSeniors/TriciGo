// ============================================================
// TG-8, Codex TG8-R1-02: the map of the home, of a trip and of its summary is as tall as the window NOW.
//
// The home read the window's height once, when its module loaded, and the sheet of the trip read it
// each time. With another app on half of the screen, the map kept the 800 points of before and its
// "i" ended under the sheet. The home, the trip, the map and the store of the sheet run for real;
// the library of the sheet and Mapbox are stand-ins.
// ============================================================

import { act } from 'react';
import { Platform } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Ride } from '@tricigo/types';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN } from '@tricigo/utils';
import { fakeMap } from './support/fakeMapbox';

installFakeLayout();

/** The sheet's own position: from where it stops at the top. */
const sheet = vi.hoisted(() => ({ position: 0, move: undefined as undefined | (() => void) }));
vi.mock('@gorhom/bottom-sheet', async (original) => ({
  ...(await original<object>()),
  useBottomSheet: () => ({ animatedPosition: { get value() { return sheet.position; } } }),
}));
vi.mock('react-native-reanimated', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    runOnJS: (fn: (value: number) => void) => fn,
    useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
    useAnimatedReaction: (prepare: () => number, react: (value: number, previous: number | null) => void, deps: unknown[]) => {
      const previous = useRef<number | null>(null);
      useEffect(() => {
        sheet.move = () => { const value = prepare(); react(value, previous.current); previous.current = value; };
        sheet.move();
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, deps);
    },
  };
});
vi.mock('@/lib/nativeMapbox', async () => ({ loadNativeMapbox: (await import('./support/fakeMapbox')).loadFakeMapbox }));
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: vi.fn() }) }));
vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  const none = () => ({ unsubscribe: vi.fn() });
  return { ...actual, rideService: { ...actual.rideService, subscribeToRide: vi.fn(none), subscribeToNewRides: vi.fn(none), subscribeToWaypoints: vi.fn(none) } };
});
// Whether the ride is still the driver's is asked to the server, which has none here.
vi.mock('@/hooks/useDriverRide', async (original) => ({ ...(await original<object>()), useDriverRideInit: () => undefined }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useTripSheetStore } from '@/stores/tripSheet.store';
import { TRIP_HEADER_H } from '@/utils/tripSheet';
import HomeScreen from '../../../app/(tabs)/index';

const os = Platform.OS;
const ride = (status: string) => ({
  id: '33333333-3333-4333-8333-333333333333', customer_id: '44444444-4444-4444-8444-444444444444', status,
  service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger',
  estimated_fare_cup: 2600, final_fare_cup: 2600, tip_amount: 1,
  pickup_address: 'Calle 23', pickup_location: { latitude: 23.1352, longitude: -82.3597 },
  dropoff_address: 'Calle 12', dropoff_location: { latitude: 23.1232, longitude: -82.3866 },
}) as unknown as Ride;

/** The window, and the screen inside it (`tabBar` points less), as the system says it. */
async function resizeWindow(height: number, tabBar = 0) {
  Object.defineProperty(document.documentElement, 'clientHeight', { configurable: true, value: height });
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 360 });
  await act(async () => { window.dispatchEvent(new Event('resize')); });
  // The home measures its screen, and the trip the box of its map, as tall as the screen.
  const screen = document.querySelector('[data-testid="bottom-sheet"], [data-testid="sheet-web-panel"]')?.parentElement;
  if (screen) await act(async () => { await layoutView(screen, { y: 0, height: height - tabBar }); await layoutView(screen.firstElementChild!, { y: 0, height: height - tabBar }); });
}
/** The top of the native sheet on the screen: it stops under the header, the one of a trip 96 points further down. */
const putSheetAt = (top: number) => act(async () => {
  sheet.position = top - TRIP_HEADER_H - (useDriverRideStore.getState().activeTrip ? 96 : 0);
  sheet.move?.();
  await new Promise((resolve) => setTimeout(resolve, 120));
});
/** Where the row of the logo and the "i" is, down from the top of the window. */
function row(): { mapHeight: number; top: number; bottom: number } {
  const { logoPosition, attributionPosition } = fakeMap.props as unknown as Record<string, { bottom: number }>;
  expect(attributionPosition!.bottom).toBe(logoPosition!.bottom);
  const mapHeight = parseFloat(getComputedStyle(document.querySelector('[role="img"]')!).height);
  const bottom = mapHeight - logoPosition!.bottom;
  return { mapHeight, top: bottom - MAP_ORNAMENT_HEIGHT, bottom };
}
const rowOver = (top: number) => ({ top: top - MAP_ORNAMENT_MARGIN - MAP_ORNAMENT_HEIGHT, bottom: top - MAP_ORNAMENT_MARGIN });

async function open(status: string | null) {
  const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(user);
  useAuthStore.setState({ user: user as never, isInitialized: true });
  useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: true } as never,
    isOnline: true, isProfileLoaded: true });
  useDriverRideStore.setState({ activeTrip: status && ride(status) } as never);
  await renderScreen(HomeScreen);
  await waitFor(() => { row(); }, 4000);
}

beforeEach(async () => {
  fakeMap.reset();
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  useTripSheetStore.setState({ rideId: null, sheet: 'trip', place: null });
  sheet.position = 10_000;
  await resizeWindow(800);
});
afterEach(async () => {
  (Platform as { OS: string }).OS = os;
  useDriverRideStore.setState({ activeTrip: null } as never);
  delete (document.documentElement as unknown as Record<string, unknown>).clientHeight;
  delete (document.documentElement as unknown as Record<string, unknown>).clientWidth;
});

it.each([['the home', null], ['a trip', 'in_progress'], ['its summary', 'completed']])('%s: a window that gets shorter, and back', async (_what, status) => {
  await open(status);
  await putSheetAt(460);
  expect(row()).toEqual({ mapHeight: 800, ...rowOver(460) });
  // Codex's: 640 of window, and the same 340 points of sheet from 300 down. The "i" was at 426.
  await resizeWindow(640);
  await putSheetAt(300);
  expect(row()).toEqual({ mapHeight: 640, ...rowOver(300) });
  // The window alone: the sheet has not moved yet, and says nothing.
  await resizeWindow(720);
  expect(row()).toEqual({ mapHeight: 720, ...rowOver(300) });
  await resizeWindow(800);
  await putSheetAt(460);
  expect(row()).toEqual({ mapHeight: 800, ...rowOver(460) });
});

it.each([['the home', null], ['a trip', 'in_progress'], ['its summary', 'completed']])('%s on the web: the window or the tab bar changes and the panel does not', async (_what, status) => {
  (Platform as { OS: string }).OS = 'web';
  await open(status);
  await resizeWindow(800, 64);
  await act(async () => layoutView(document.querySelector('[data-testid="sheet-web-panel"]')!, { y: 396, height: 340 }));
  expect(row()).toEqual({ mapHeight: 800, ...rowOver(800 - 64 - 340) });
  await resizeWindow(800);
  expect(row()).toEqual({ mapHeight: 800, ...rowOver(800 - 340) });
  await resizeWindow(640);
  expect(row()).toEqual({ mapHeight: 640, ...rowOver(640 - 340) });
});
