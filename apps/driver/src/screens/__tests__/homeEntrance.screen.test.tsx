// ============================================================
// How the driver's home comes in (TG-110 over the motion base of TG-457).
//
// The home of TG-110 measures its own height on the view inside the panel that fades in. On the
// first draw it is simply there; after a trip it fades in, and with "reduce motion" it is there at
// once. In the three cases the header, the day and «Desconectar» are the same.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessibilityInfo } from 'react-native';
import * as Notifications from 'expo-notifications';
import { playAnimations } from '@tricigo/screen-test/animated';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { motion } from '@tricigo/theme';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => 'THE TRIP', useActiveTripMapData: () => ({}) }));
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
import { useLocationStore } from '@/stores/location.store';
import { useDriverRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const USER = { id: '11111111-1111-4111-8111-1111111111f1', full_name: 'Ana Uno', role: 'driver', email: null };
const PROFILE = '22222222-2222-4222-8222-2222222222f1';
const FULL_ENTER_MS = motion.full.enter.ms;

const sheet = () => document.querySelector<HTMLElement>('[data-testid="bottom-sheet"]');

/** How visible the sheet is: its opacity and that of everything around it. */
function shown(): number {
  let el: HTMLElement | null = sheet();
  expect(el, 'the home is drawn').not.toBeNull();
  let opacity = 1;
  for (; el; el = el.parentElement) opacity *= parseFloat(getComputedStyle(el).opacity || '1');
  return opacity;
}

async function reduceMotion(on: boolean) {
  // Under react-native-web in jsdom the phone always asks for less motion.
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(on);
  resetMotionForTests();
  configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
  await act(async () => { startMotion(); });
}

async function openHome() {
  const profile = { id: PROFILE, user_id: USER.id, status: 'approved', is_online: true, is_on_break: false };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile]));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
  useDriverStore.setState({ profile: profile as never, isOnline: true, isProfileLoaded: true } as never);
  useLocationStore.setState({ latitude: 23.11, longitude: -82.31 } as never);
  await renderScreen(HomeScreen);
}

const trip = (on: boolean) => act(async () => {
  useDriverRideStore.setState({ activeTrip: (on ? { id: 'trip-1', status: 'in_progress' } : null) as never });
});

/** The parts of the home that TG-110 lays out. */
function expectWholeHome() {
  expect(document.querySelector('[data-testid="home-summary"]')).not.toBeNull();
  expect(screenText()).toContain(tr('home.go_offline', D));
}

beforeEach(() => {
  vi.useFakeTimers({
    now: Date.parse('2026-12-18T15:00:00Z'),
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // "useNativeDriver is not supported" in a browser
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
  useDriverRideStore.setState({ activeTrip: null });
  playAnimations();
});
afterEach(() => {
  useDriverRideStore.setState({ activeTrip: null });
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetMotionForTests();
});

describe('the driver home comes in', { timeout: 60_000 }, () => {
  it.each([false, true])('whole on its first draw, with "reduce motion" %s', async (on) => {
    await reduceMotion(on);
    await openHome();
    expect(shown()).toBe(1);
    await advance(FULL_ENTER_MS + 400);
    expect(shown()).toBe(1);
    expectWholeHome();
  });

  it('fading in after a trip, and never stays hidden', async () => {
    await reduceMotion(false);
    await openHome();
    await trip(true);
    expect(sheet()).toBeNull();
    await trip(false);
    expect(shown()).toBeLessThan(1);
    await advance(FULL_ENTER_MS + 400);
    expect(shown()).toBe(1);
    expectWholeHome();
  });

  it('at once after a trip with "reduce motion"', async () => {
    await reduceMotion(true);
    await openHome();
    await trip(true);
    await trip(false);
    expect(shown()).toBe(1);
    expectWholeHome();
  });
});
