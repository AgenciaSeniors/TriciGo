// ============================================================
// TG-8 delivery 2, TG8-02: on the driver home the Mapbox logo and the "i" sit
// above the sheet wherever it settles. The map is as tall as the window but the
// sheet lives in the tab screen, above the tab bar; the old code put them at a
// fixed 45 % of the window (cross-review tg8-map-attribution round 1).
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { Animated, Dimensions, Platform } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { emptyRestResponse, installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN, MAP_ORNAMENT_STRIP, placeMapOrnaments } from '@tricigo/utils';

installFakeLayout();

// The home reads the window's height when its module loads: an 800 pt phone.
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
  // The library adds a rest of its own, as tall as the content, up to this (none: all its container).
  contentRestMax: undefined as number | undefined,
  style: undefined as unknown,
  // The library's own position of the sheet (TG8-01): set it and call move().
  position: 400,
  move: undefined as ((position: number) => void) | undefined,
  // The sheet says onChange when its opening ends. Held, the test says it.
  opening: false,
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
    home.contentRestMax = p.maxDynamicContentSize as number | undefined;
    home.onChange = p.onChange as (index: number) => void;
    return createElement(actual.default, { ...p, onChange: home.opening ? undefined : p.onChange, ref });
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
import type { HomeSheetCover } from '@/stores/homeSheet.store';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import HomeScreen from '../../../app/(tabs)/index';

describe('the home sheet says where it rests (TG8-02)', () => {
  const noop = vi.fn();
  const props: HomeBottomSheetProps = {
    isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
    needsSelfieCheck: true, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: true,
    todayEarnings: { amount: 0, trips: 0 }, yesterdayEarnings: { amount: 1200, trips: 3 }, userName: 'Triciclo',
    navCountdown: 5, nearestHotZone: { lat: 23.1, lng: -82.3, distance: 2 }, nearestHotspot: null,
    fatigueLevel: 'none', sessionHours: 0,
    whatsappGroupUrl: 'https://chat.whatsapp.com/x', systemDropTime: '16:50', offerPauseTime: '17:30',
    emailNotice: { email: 'chofer@example.com', linkSent: false, resending: false },
    onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
    onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
    onResendEmailLink: noop, onDismissEmailNotice: noop,
    ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
  };

  it.each([false, true])('online %s: its real top, on mount and as it moves, also between snap points', async (isOnline) => {
    const seen: HomeSheetCover[] = [];
    home.position = 404.8;
    await renderScreen(() => <HomeBottomSheet {...props} isOnline={isOnline} onSheetCover={(c) => seen.push(c)} />);
    expect(seen.at(-1)).toEqual({ top: 405 });
    // The dynamic detent of TG8-01 (110.4) and a content change that moves it without a new index.
    for (const top of [262, 110.4, 150, 404.8]) {
      await act(async () => { home.move?.(top); await new Promise((r) => setTimeout(r, 120)); });
      expect(seen.at(-1)).toEqual({ top: Math.round(top) });
    }
  });

  it('caps its tallest rest where it is told (TG8-02)', async () => {
    home.snapPoints.length = 0;
    await renderScreen(() => <HomeBottomSheet {...props} maxSheetPx={300} containerPx={600} />);
    expect(home.snapPoints.at(-1)).toEqual([270, 300]);
    // The content-sized rest too: a long content rose over the header (useAnimatedDetents).
    expect(home.contentRestMax).toBe(300);
  });

  // TG8-C3-05: every stop, not only the last; one height once; the rest keeps its index.
  it('caps every stop on a 360 pt window (296 above the tabs, 84 pt header)', async () => {
    home.snapPoints.length = 0;
    await renderScreen(() => <HomeBottomSheet {...props} maxSheetPx={168} containerPx={296} />);
    expect(home.snapPoints.at(-1)).toEqual([133.2, 168]);
    expect(home.contentRestMax).toBe(168);
  });

  // TG-463: a sheet whose stops change while the library opens it can stay closed, and "Conectarme" with it.
  it.each([false, true])('online %s: its stops do not change until it opened', async (isOnline) => {
    home.snapPoints.length = 0;
    home.opening = true;
    try {
      let measured: (m: { maxSheetPx: number; containerPx: number }) => void = noop;
      const Measured = () => {
        const [m, setM] = React.useState<{ maxSheetPx: number | null; containerPx: number | null }>({ maxSheetPx: null, containerPx: null });
        measured = setM;
        return <HomeBottomSheet {...props} isOnline={isOnline} {...m} />;
      };
      await renderScreen(Measured);
      const master = home.snapPoints[0];
      for (const m of [{ containerPx: 600, maxSheetPx: 510 }, { containerPx: 600, maxSheetPx: 300 }]) {
        await act(async () => measured(m));
        // Not even a new array with the same stops.
        expect(home.snapPoints.at(-1)).toBe(master);
        expect(home.contentRestMax).toBeUndefined();
      }
      await act(async () => home.onChange!(isOnline ? 1 : 0));
      expect(home.snapPoints.at(-1)).toEqual(isOnline ? [108, 270, 300] : [270, 300]);
      expect(home.contentRestMax).toBe(300);
    } finally {
      home.opening = false;
    }
  });

  it('a cap under the resting stop leaves master’s ladder', async () => {
    home.snapPoints.length = 0;
    await renderScreen(() => <HomeBottomSheet {...props} maxSheetPx={100} containerPx={296} />);
    expect(home.snapPoints.at(-1)).toEqual(['45%', '65%', '85%']);
  });
});

describe('on the web the sheet reports its panel height (TG8-05)', () => {
  const noop = vi.fn();
  const props: HomeBottomSheetProps = {
    isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
    needsSelfieCheck: true, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: true,
    todayEarnings: { amount: 0, trips: 0 }, yesterdayEarnings: { amount: 1200, trips: 3 }, userName: 'Triciclo',
    navCountdown: 5, nearestHotZone: { lat: 23.1, lng: -82.3, distance: 2 }, nearestHotspot: null,
    fatigueLevel: 'none', sessionHours: 0,
    whatsappGroupUrl: 'https://chat.whatsapp.com/x', systemDropTime: '16:50', offerPauseTime: '17:30',
    emailNotice: { email: 'chofer@example.com', linkSent: false, resending: false },
    onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
    onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
    onResendEmailLink: noop, onDismissEmailNotice: noop,
    ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
  };

  it('the opaque web panel is the cover, whatever its content', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      const seen: HomeSheetCover[] = [];
      await renderScreen(() => <HomeBottomSheet {...props} onSheetCover={(c) => seen.push(c)} />);
      const panel = document.querySelector('[data-testid="sheet-web-panel"]')!;
      expect(panel).not.toBeNull();
      await act(async () => { await layoutView(panel, { y: 600, height: 244 }); });
      expect(seen.at(-1)).toEqual({ px: 244 });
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

describe('the home map keeps the logo above the sheet and under the header (TG8-01, TG8-02)', { timeout: 30_000 }, () => {
  it.each([[0, 24], [24, 44]])('with a %d pt bottom inset and a %d pt top inset, wherever the sheet stops', async (bottomInset) => {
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
    const windowH = Dimensions.get('window').height;
    expect(windowH).toBe(800);
    const screenH = windowH - 64 - bottomInset;
    const screen = document.querySelector('[data-testid="bottom-sheet"]')!.parentElement!;
    await act(async () => { await layoutView(screen.firstElementChild!, { y: 0, height: screenH }); });
    // The floating header: the first child of the screen after the map and the scrim.
    const header = [...screen.children].find((c) => (c as HTMLElement).getAttribute('pointer-events') === 'box-none'
      || getComputedStyle(c as HTMLElement).zIndex === '10') as HTMLElement | undefined;
    expect(header).toBeDefined();
    await act(async () => { await layoutView(header!, { y: 0, height: 82 }); });
    // The tallest rest leaves 44 pt under the 82 pt header.
    const tallest = home.snapPoints.at(-1)!.at(-1) as number;
    expect(tallest).toBe(Math.min(0.85 * screenH, screenH - 82 - MAP_ORNAMENT_STRIP));
    expect(home.contentRestMax).toBe(tallest);
    const drawn = home.snapPoints.length;
    const { onChange } = home;
    for (const top of [screenH - tallest, 262, 110.4, screenH * 0.55]) {
      await act(async () => { home.move?.(top); await new Promise((r) => setTimeout(r, 120)); });
      const covers = home.ornamentCovers.at(-1) as Covers;
      expect(covers).toEqual({ mapHeight: windowH, top: 82, bottom: windowH - Math.round(top) });
      // The logo and the "i" sit inside the map, under the header and over the sheet when there is room.
      const b = placeMapOrnaments(covers);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(windowH - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(82);
      if (Math.round(top) >= 82 + MAP_ORNAMENT_STRIP) expect(b).toBeGreaterThanOrEqual(covers.bottom + MAP_ORNAMENT_MARGIN);
      expectVeilAround(windowH, b);
    }
    // Only the map followed it: the home, and the sheet under the finger, were not drawn again.
    expect(home.snapPoints).toHaveLength(drawn);
    // And when something else draws the home, the sheet gets the same stops and the same onChange.
    const stops = home.snapPoints.at(-1);
    await act(async () => { useDriverStore.setState({ profile: { ...useDriverStore.getState().profile! } }); });
    expect(home.snapPoints.length).toBeGreaterThan(drawn);
    expect(home.snapPoints.at(-1)).toBe(stops);
    expect(home.onChange).toBe(onChange);
    // Online there is no veil.
    await act(async () => { useDriverStore.setState({ isOnline: true }); });
    expect(veil()).toHaveLength(0);
  });
});

describe('Expo-web home (TG8-07)', { timeout: 30_000 }, () => {
  it('counts the panel and the tab bar under it, and caps the panel', async () => {
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'web';
    try {
      home.ornamentCovers.length = 0;
      const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
      const backend = installFakeSupabase();
      backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
      backend.onPath('/rest/v1/rpc/', () => json(null));
      await backend.signIn(user);
      useAuthStore.setState({ user: user as never, isInitialized: true });
      useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: false } as never,
        isOnline: false, isProfileLoaded: true });
      await renderScreen(HomeScreen);
      const panel = document.querySelector('[data-testid="sheet-web-panel"]') as HTMLElement;
      const screen = panel.parentElement!;
      const mapBox = screen.firstElementChild as HTMLElement;
      await act(async () => { await layoutView(mapBox, { y: 0, height: 736 }); });
      const header = [...screen.children].find((c) => getComputedStyle(c as HTMLElement).zIndex === '10') as HTMLElement;
      await act(async () => { await layoutView(header, { y: 0, height: 82 }); });
      await act(async () => { await layoutView(panel, { y: 110, height: 625.6 }); });
      expect(home.ornamentCovers.at(-1)).toEqual({ mapHeight: 800, top: 82, bottom: 625.6 + 64 });
      expect(panel.style.maxHeight).toBe(`${736 - 82 - MAP_ORNAMENT_STRIP}px`);
    } finally {
      (Platform as { OS: string }).OS = os;
    }
  });
});
