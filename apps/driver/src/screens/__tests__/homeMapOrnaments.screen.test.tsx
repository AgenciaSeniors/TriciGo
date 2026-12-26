// ============================================================
// TG-8 delivery 2, TG8-02: on the driver home the Mapbox logo and the "i" sit
// above the sheet wherever it settles. The map is as tall as the window but the
// sheet lives in the tab screen, above the tab bar; the old code put them at a
// fixed 45 % of the window (cross-review tg8-map-attribution round 1).
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import type React from 'react';
import { act } from 'react';
import { Animated, Dimensions, Platform } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN, MAP_ORNAMENT_STRIP, placeMapOrnaments, type HomeSheetPlace } from '@tricigo/utils';

installFakeLayout();

// An 800 pt phone. How it follows a window that changes is in mapWindow.
await vi.hoisted(async () => {
  const { Dimensions } = await import('react-native');
  const get = Dimensions.get.bind(Dimensions);
  (Dimensions as { get: typeof Dimensions.get }).get = ((key: 'window' | 'screen') =>
    (key === 'window' ? { width: 360, height: 800, scale: 1, fontScale: 1 } : get(key))) as typeof Dimensions.get;
});

type Covers = { mapHeight: number; top: number; bottom: number };
const home = vi.hoisted(() => ({
  ornamentCovers: [] as Array<Covers | number | undefined>,
  snapPoints: [] as Array<(string | number)[] | undefined>,
  // The library's own position of the sheet (TG8-01), from where it stops at the top: set it and call move().
  position: 400,
  move: undefined as ((position: number) => void) | undefined,
  onChange: undefined as ((index: number) => void) | undefined,
}));

const network = vi.hoisted(() => ({ config: null as null | { reachabilityUrl: string; reachabilityMethod: string; useNativeReachability: boolean; reachabilityTest: (r: Response) => Promise<boolean> }, failure: null as null | (() => void), listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean | null }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn((config) => { network.config = config; }), refresh: vi.fn(async () => ({ isConnected: true })),
    addEventListener: vi.fn((fn) => { network.listeners.add(fn); return () => network.listeners.delete(fn); }),
    fetch: vi.fn(async () => ({ isConnected: true })),
  },
}));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return { ...actual, setNetworkFailureListener: (fn: () => void) => { network.failure = fn; },
    rideService: { ...actual.rideService, subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })), subscribeToNewRides: vi.fn(() => ({ unsubscribe: vi.fn() })) } };
});
vi.mock('@/components/RideMapView', () => ({
  RideMapView: (p: { ornamentCovers?: Covers | number }) => { home.ornamentCovers.push(p.ornamentCovers); return null; },
  default: () => null,
}));
// The stand-in sheet keeps its snap points; its position comes from the test.
vi.mock('@gorhom/bottom-sheet', async (original) => {
  const actual = await original<Record<string, unknown> & { default: React.ComponentType<Record<string, unknown>>; useBottomSheet: () => object }>();
  const { createElement, forwardRef } = await import('react');
  const Sheet = forwardRef<unknown, Record<string, unknown>>(function Sheet(p, ref) {
    home.snapPoints.push(p.snapPoints as (string | number)[]);
    home.onChange = p.onChange as (index: number) => void;
    return createElement(actual.default, { ...p, ref });
  });
  return { ...actual, default: Sheet, useBottomSheet: () => ({ ...actual.useBottomSheet(), animatedPosition: { get value() { return home.position; } } }) };
});
vi.mock('react-native-reanimated', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    runOnJS: (fn: (value: number) => void) => fn,
    useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
    useAnimatedReaction: (prepare: () => number, react: (value: number, previous: number | null) => void) => {
      const previous = useRef<number | null>(null);
      useEffect(() => {
        const run = () => { const v = prepare(); react(v, previous.current); previous.current = v; };
        home.move = (position) => { home.position = position; run(); };
        run();
      }, [prepare, react]);
    },
  };
});
vi.mock('@/components/DriverTripView', () => ({ DriverTripView: () => null, useActiveTripMapData: () => null }));
// The floating bubble is a native module.
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => undefined),
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { HOME_SHEET_MIN_MAP_H } from '@/utils/homeSheet';
import HomeScreen from '../../../app/(tabs)/index';

const noop = vi.fn();
const props: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: true, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: true,
  todayEarnings: { amount: 0, trips: 0 }, yesterdayEarnings: { amount: 1200, trips: 3 }, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null, fatigueLevel: 'none', sessionHours: 0,
  topInset: 84, containerHeight: 736,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};

describe('the home sheet says where it is (TG8-02)', () => {
  it.each([false, true])('online %s: its real top, on mount and as it moves, also between snap points', async (isOnline) => {
    const seen: HomeSheetPlace[] = [];
    home.position = 320.8;
    await renderScreen(() => <HomeBottomSheet {...props} isOnline={isOnline} onSheetCover={(c) => seen.push(c)} />);
    expect(seen.at(-1)).toEqual({ top: 405 });
    // Between two stops too: only the library's own position says that.
    for (const position of [262, 110.4, 150, 404.8]) {
      await act(async () => { home.move?.(position); await new Promise((r) => setTimeout(r, 120)); });
      expect(seen.at(-1)).toEqual({ top: Math.round(84 + position) });
    }
  });

  it('on the web, the opaque panel is the cover, and it stops where the sheet of a phone does (TG8-05)', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      const seen: HomeSheetPlace[] = [];
      await renderScreen(() => <HomeBottomSheet {...props} onSheetCover={(c) => seen.push(c)} />);
      const panel = document.querySelector<HTMLElement>('[data-testid="sheet-web-panel"]')!;
      await act(async () => { await layoutView(panel, { y: 492, height: 244 }); });
      expect(seen.at(-1)).toEqual({ px: 244 });
      expect(panel.style.maxHeight).toBe(`${736 - 84 - HOME_SHEET_MIN_MAP_H}px`);
    } finally {
      (Platform as { OS: string }).OS = os;
    }
  });
});

const veil = () => [...document.querySelectorAll<HTMLElement>('[data-testid="offline-veil"]')];
/** Offline, a veil lies over the whole map but the logo and the "i" (up to 124 points across), `b` points from its bottom. */
function expectVeilAround(mapHeight: number, b: number) {
  const px = (value: string) => (value === '' ? null : parseFloat(value));
  const parts = veil().map((part) => {
    const { top, height, bottom, left } = getComputedStyle(part);
    const y = px(top)!;
    return { from: y, to: bottom === '0px' ? mapHeight : y + px(height)!, left: px(left)! };
  });
  const logo = { from: mapHeight - b - MAP_ORNAMENT_HEIGHT, to: mapHeight - b };
  expect(parts.filter((part) => part.from < logo.to && part.to > logo.from && part.left < 124)).toEqual([]);
  // One band after the other, from the top of the map to its bottom.
  const bands = parts.sort((one, other) => one.from - other.from);
  expect([bands[0]!.from, bands.at(-1)!.to]).toEqual([0, mapHeight]);
  for (const [i, band] of bands.entries()) if (i > 0) expect(band.from).toBe(bands[i - 1]!.to);
}

async function openHome() {
  home.ornamentCovers.length = 0;
  home.snapPoints.length = 0;
  const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(user);
  useAuthStore.setState({ user: user as never, isInitialized: true });
  useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: false } as never,
    isOnline: false, isProfileLoaded: true });
  await renderScreen(HomeScreen);
}
/** The screen inside the window, and the header that floats over its map. */
async function layoutHome(screen: Element, screenH: number, headerH: number) {
  await act(async () => { await layoutView(screen, { y: 0, height: screenH }); });
  const header = [...screen.children].find((c) => getComputedStyle(c).zIndex === '10');
  expect(header).toBeDefined();
  await act(async () => { await layoutView(header!, { y: 0, height: headerH }); });
}

describe('the home map keeps the logo above the sheet and under the header (TG8-01, TG8-02)', { timeout: 30_000 }, () => {
  it.each([[0, 24], [24, 44]])('with a %d pt bottom inset and a %d pt top inset, wherever the sheet stops', async (bottomInset, topInset) => {
    setSafeAreaInsets({ top: topInset, bottom: bottomInset });
    await openHome();
    const windowH = Dimensions.get('window').height;
    expect(windowH).toBe(800);
    const screenH = windowH - 64 - bottomInset;
    // The sheet stops under the header it expects; the header with larger text is taller.
    const stopsAt = topInset + 60;
    const headerH = topInset + 90;
    await layoutHome(document.querySelector('[data-testid="bottom-sheet"]')!.parentElement!, screenH, headerH);
    const tallest = home.snapPoints.at(-1)!.at(-1) as number;
    expect(tallest).toBe(screenH - stopsAt - HOME_SHEET_MIN_MAP_H);
    const drawn = home.snapPoints.length;
    for (const top of [screenH - tallest, 262, headerH + MAP_ORNAMENT_STRIP, headerH + 10, screenH * 0.55]) {
      await act(async () => { home.move?.(top - stopsAt); await new Promise((r) => setTimeout(r, 120)); });
      const covers = home.ornamentCovers.at(-1) as Covers;
      expect(covers).toEqual({ mapHeight: windowH, top: headerH, bottom: windowH - Math.round(top) });
      // The logo and the "i" sit inside the map, under the header and over the sheet when there is room.
      const b = placeMapOrnaments(covers);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(windowH - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(headerH);
      if (Math.round(top) >= headerH + MAP_ORNAMENT_STRIP) expect(b).toBeGreaterThanOrEqual(covers.bottom + MAP_ORNAMENT_MARGIN);
      expectVeilAround(windowH, b);
    }
    // Only the map followed it: the home, and the sheet under the finger, were not drawn again.
    expect(home.snapPoints).toHaveLength(drawn);
    // Online there is no veil.
    await act(async () => { useDriverStore.setState({ isOnline: true }); });
    expect(veil()).toHaveLength(0);
  });

  it('on the web, counts the panel and the tab bar under it (TG8-07)', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      await openHome();
      const panel = document.querySelector<HTMLElement>('[data-testid="sheet-web-panel"]')!;
      await layoutHome(panel.parentElement!, 700, 82);
      await act(async () => { await layoutView(panel, { y: 200, height: 500 }); });
      expect(home.ornamentCovers.at(-1)).toEqual({ mapHeight: 800, top: 82, bottom: 500 + 100 });
    } finally {
      (Platform as { OS: string }).OS = os;
    }
  });
});
