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
import { snapPointPx } from '@tricigo/utils';

installFakeLayout();

// The home reads the window's height when its module loads: an 800 pt phone.
await vi.hoisted(async () => {
  const { Dimensions } = await import('react-native');
  const get = Dimensions.get.bind(Dimensions);
  (Dimensions as { get: typeof Dimensions.get }).get = ((key: 'window' | 'screen') =>
    (key === 'window' ? { width: 360, height: 800, scale: 1, fontScale: 1 } : get(key))) as typeof Dimensions.get;
});

const home = vi.hoisted(() => ({
  ornamentsBottom: [] as Array<number | undefined>,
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
  RideMapView: (p: { ornamentsBottom?: number }) => { home.ornamentsBottom.push(p.ornamentsBottom); return null; },
  default: () => null,
}));
// The stand-in sheet ignores onChange; keep it, so a test can settle the sheet at a snap point.
vi.mock('@gorhom/bottom-sheet', async (original) => {
  const actual = await original<Record<string, unknown> & { default: React.ComponentType<Record<string, unknown>> }>();
  const { createElement, forwardRef } = await import('react');
  const Sheet = forwardRef<unknown, Record<string, unknown>>(function Sheet(p, ref) {
    home.onChange = p.onChange as ((i: number) => void) | undefined;
    return createElement(actual.default, { ...p, ref });
  });
  return { ...actual, default: Sheet };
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

import { HomeBottomSheet, type HomeBottomSheetProps, type HomeSheetCover } from '@/components/HomeBottomSheet';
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

  it.each([
    [false, ['45%', '65%', '85%']],
    [true, ['18%', '45%', '85%']],
  ] as const)('online %s: on mount and after each settle', async (isOnline, ladder) => {
    const seen: HomeSheetCover[] = [];
    await renderScreen(() => <HomeBottomSheet {...props} isOnline={isOnline} onSheetCover={(c) => seen.push(c)} />);
    expect(seen.at(-1)).toEqual({ snap: isOnline ? '45%' : '45%' });
    for (const [i, snap] of ladder.entries()) {
      await act(async () => { home.onChange?.(i); });
      expect(seen.at(-1)).toEqual({ snap });
    }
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

describe('the home map keeps the logo above the sheet (TG8-02)', { timeout: 30_000 }, () => {
  it.each([0, 24])('with a %d pt bottom inset, at every rest of the offline sheet', async (bottomInset) => {
    home.ornamentsBottom.length = 0;
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    await backend.signIn(user);
    useAuthStore.setState({ user: user as never, isInitialized: true });
    useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true });
    await renderScreen(HomeScreen);
    // The tab bar is 64 pt plus the inset.
    const windowH = Dimensions.get('window').height;
    expect(windowH).toBe(800);
    const screenH = windowH - 64 - bottomInset;
    const screen = document.querySelector('[data-testid="bottom-sheet"]')!.parentElement!;
    await act(async () => { await layoutView(screen, { y: 0, height: screenH }); });
    for (const [i, snap] of (['45%', '65%', '85%'] as const).entries()) {
      await act(async () => { home.onChange?.(i); });
      const sheetTopFromMapBottom = windowH - screenH + snapPointPx(snap, screenH);
      expect(home.ornamentsBottom.at(-1)).toBeCloseTo(sheetTopFromMapBottom, 5);
    }
  });
});
