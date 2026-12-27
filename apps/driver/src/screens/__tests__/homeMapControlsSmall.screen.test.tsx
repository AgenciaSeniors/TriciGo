// ============================================================
// Driver home on a 320×480 phone: the map's round buttons are never under the sheet
// (TG-110 m3 round 2, B4).
//
// The tab bar takes 64 pt plus the bottom safe area ((tabs)/_layout.tsx), so the home's container
// is 480 − 64 − bottom. The right column (popular zones, simple map, suggest a place) used to sit at
// fixed tops while the sheet's lowest snap grew to hold the day's numbers and the action: at a
// 24 pt bottom inset, online with a last ride, «Sugerir lugar» ended 16 pt inside the sheet (40 pt
// at 48). Now the column fits in the room left above the sheet's lowest snap
// (utils/homeSheet homeMapControlsLayout); what does not fit hides, least important first.
//
// onLayout does not run in jsdom: the home sizes itself on the window minus the tab bar, which is
// what onLayout reports on a phone. A button's bounds are its laid-out top and its 44 pt.
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import * as Notifications from 'expo-notifications';
import { advance, renderScreen } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { tr } from '@tricigo/screen-test/i18n';
import { rideService } from '@tricigo/api';

vi.mock('@react-native-community/netinfo', () => ({
  default: {
    addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })),
    configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true, isInternetReachable: true })),
  },
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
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
import { useLastRideStore } from '@/stores/lastRide.store';
import { useLocationStore } from '@/stores/location.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const USER = { id: '11111111-1111-4111-8111-1111111111e1', full_name: 'Ana Uno', role: 'driver', email: null };
const PROFILE = '22222222-2222-4222-8222-2222222222e1';
const RIDE = '33333333-3333-4333-8333-3333333333e1';
const BUTTON = 44;

const LABELS = {
  popular: () => tr('home.popular_zones_toggle', D),
  simple: () => tr('home.simple_map_toggle', D),
  suggest: () => tr('home.suggest_poi', D),
} as const;

/** The laid-out top (window y) of the round button with that label, or null if not shown. */
function buttonTop(label: string): number | null {
  let el = document.querySelector(`[aria-label="${label}"]`) as HTMLElement | null;
  if (!el) return null;
  while (el && getComputedStyle(el).position !== 'absolute') el = el.parentElement;
  expect(el, `${label} is absolutely placed`).not.toBeNull();
  return parseFloat(getComputedStyle(el!).top);
}
const lowestSnap = () =>
  (JSON.parse((document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement).dataset.snapPoints!) as number[])[0]!;

async function showHome({ windowW, windowH, top, bottom, onBreak, lastRide }: {
  windowW: number; windowH: number; top: number; bottom: number; onBreak: boolean; lastRide: boolean;
}) {
  vi.useFakeTimers({ now: Date.parse('2026-12-18T15:00:00Z') });
  setSafeAreaInsets({ top, bottom });
  const real = Dimensions.get.bind(Dimensions);
  vi.spyOn(Dimensions, 'get').mockImplementation(((dim: 'window' | 'screen') => ({ ...real(dim), width: windowW, height: windowH })) as never);
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue({ status: 'granted', granted: true, canAskAgain: true } as never);
  vi.spyOn(rideService, 'getPopularLocations').mockResolvedValue([
    { lat: 23.112, lng: -82.311, count: 12, kind: 'pickup' },
  ] as never);
  const profile = { id: PROFILE, user_id: USER.id, status: 'approved', is_online: true, is_on_break: onBreak };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile]));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // Today's earnings read holds the last ride (2,600 − 390), so its figure stays shown.
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, lastRide && !req.path.includes('completed_at=lt.') ? [{
    id: RIDE, status: 'completed', final_fare_cup: 2600, estimated_fare_cup: 2600, tip_amount: 0, driver_id: PROFILE,
    completed_at: new Date().toISOString(), ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 390 }],
  }] : []));
  useAuthStore.setState({ sessionUserId: undefined, sessionGeneration: 0 });
  useAuthStore.getState().setUser(USER as never);
  await backend.signIn(USER);
  useDriverStore.setState({ profile: profile as never, isOnline: true, isProfileLoaded: true } as never);
  useLocationStore.setState({ latitude: 23.11, longitude: -82.31 } as never);
  useLastRideStore.setState({ last: null });
  if (lastRide) useLastRideStore.getState().setLast({ driverId: PROFILE, rideId: RIDE, netCup: 2210 });
  await renderScreen(HomeScreen);
  await advance(0);
  await advance(0);
}

describe('m3 B4 round 2: on a small phone the map buttons sit above the sheet', { timeout: 60_000 }, () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setSafeAreaInsets({ top: 0, bottom: 0 }); });

  const cases = [0, 24, 48].flatMap((bottom) => [false, true].flatMap((onBreak) => [false, true].map((lastRide) => (
    [`bottom ${bottom}, ${onBreak ? 'on a break' : 'online'}, ${lastRide ? 'with' : 'without'} a last ride`, { bottom, onBreak, lastRide }] as const
  ))));

  it.each(cases)('320×480, top 24, %s', async (_, c) => {
    await showHome({ windowW: 320, windowH: 480, top: 24, ...c });
    const containerH = 480 - 64 - c.bottom;
    const sheetTop = containerH - lowestSnap();
    const shown: string[] = [];
    for (const [key, label] of Object.entries(LABELS)) {
      const t = buttonTop(label());
      if (t == null) continue;
      shown.push(key);
      expect(t, `${key} under the header`).toBeGreaterThanOrEqual(24 + 52);
      expect(t + BUTTON, `${key} ends above the sheet (top ${sheetTop})`).toBeLessThanOrEqual(sheetTop);
    }
    // The most important button stays while one fits; hidden ones are the least important.
    const order = ['popular', 'simple', 'suggest'];
    expect(shown).toEqual(order.slice(0, shown.length));
    // The day's numbers and the action: the sheet's lowest snap holds them (homeSheetSmall).
    expect(document.querySelector('[data-testid="home-summary"]')).not.toBeNull();
    if (c.lastRide) expect(document.querySelector('[data-testid="home-summary"]')!.textContent).toContain('2,210');
  });

  it('390×844 keeps the three buttons at their usual places', async () => {
    await showHome({ windowW: 390, windowH: 844, top: 47, bottom: 34, onBreak: false, lastRide: true });
    expect(buttonTop(LABELS.popular())).toBe(47 + 64);
    expect(buttonTop(LABELS.simple())).toBe(47 + 116);
    expect(buttonTop(LABELS.suggest())).toBe(47 + 168);
  });
});
