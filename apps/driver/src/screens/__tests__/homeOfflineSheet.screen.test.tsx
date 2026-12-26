// ============================================================
// Driver home off shift (app/(tabs)/index.tsx): "Conectarme" and the notices
// (TG-96 points 18 and 19).
//
// 18. The sheet opens at 45 % and the notices were above "Conectarme": with
//     three of them the button was out of sight. Since TG-110 the button is
//     pinned to the bottom of the sheet and only one notice shows.
// 19. "Te desconectamos a las…" lasts 3 hours, but nothing looked at the clock
//     again: it stayed until something else made the screen render.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Animated, AppState } from 'react-native';
import { router } from 'expo-router';
import { advance, getButton, renderScreen, screenText, waitFor, isDisabled, press } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import * as Notifications from 'expo-notifications';
import NetInfo from '@react-native-community/netinfo';
import { colors, cubanLight } from '@tricigo/theme';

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
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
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
import { SYSTEM_DROP_NOTICE_MAX_AGE_MS } from '@/lib/systemDropNotice';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
/** "Conectarme": a switch, not a button, for a screen reader. */
function goOnline(): HTMLElement {
  const hits = document.querySelectorAll(`[role="switch"][aria-label="${tr('home.go_online', D)}"]`);
  expect(hits).toHaveLength(1);
  return hits[0]! as HTMLElement;
}
/** Every notice on screen, in order. */
const notices = () => [...document.querySelectorAll('[role="alert"]')];

describe('home off shift: "Conectarme" is where the sheet opens', () => {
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
  const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;

  // The owner decided dark text on orange (2026-12-20). White was 3.3:1 at the start of the gradient and 1.8:1 at its end.
  it.each([
    ['home.go_online', { isOnline: false }],
    ['home.resume_work', { isOnline: true, isOnBreak: true }],
  ])('%s is read on both ends of its orange', async (key, state) => {
    await renderScreen(Sheet, { ...props, ...state });
    const label = [...document.querySelectorAll<HTMLElement>('[dir="auto"]')].find((el) => el.textContent === tr(key, D))!;
    const luminance = (rgb: number[]) => rgb
      .map((c) => c / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0);
    const text = luminance(getComputedStyle(label).color.match(/\d+/g)!.slice(0, 3).map(Number));
    for (const end of [colors.brand.orange, cubanLight.accent.warm]) {
      const ground = luminance([1, 3, 5].map((i) => parseInt(end.slice(i, i + 2), 16)));
      expect((Math.max(text, ground) + 0.05) / (Math.min(text, ground) + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the shift but replaces searching when Supabase is unreachable, including unknown recovery', async () => {
    await renderScreen(Sheet, { ...props, isOnline: true });
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    expect(screenText()).toContain('Sin conexión · reintentando');
    expect(screenText()).not.toContain(tr('home.idle_status', D));
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: null }); });
    expect(screenText()).toContain('Sin conexión · reintentando');
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    expect(screenText()).toContain(tr('home.idle_status', D));
  });

  it('configures a GET health check that requires 200, and immediately rechecks unanswered transport with a five second throttle', async () => {
    expect(network.config).toMatchObject({ reachabilityMethod: 'GET', useNativeReachability: false });
    expect(network.config?.reachabilityUrl).toMatch(/\/auth\/v1\/health$/);
    expect(await network.config!.reachabilityTest(new Response(null, { status: 200 }))).toBe(true);
    expect(await network.config!.reachabilityTest(new Response(null, { status: 204 }))).toBe(false);
    vi.useFakeTimers();
    network.failure!();
    network.failure!();
    expect(NetInfo.refresh).toHaveBeenCalledTimes(1);
    await advance(5001);
    network.failure!();
    expect(NetInfo.refresh).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });

  it('keeps break context during an outage', async () => {
    await renderScreen(Sheet, { ...props, isOnline: true, isOnBreak: true });
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    expect(screenText()).toContain(tr('home.break_status', D));
    expect(screenText()).toContain('Sin conexión · reintentando');
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
  });

  it('the button is pinned to the bottom of the sheet, whatever the notice (TG-110)', async () => {
    await renderScreen(Sheet, { ...props, isIneligible: true });
    expect(notices()).toHaveLength(1);
    const footer = document.querySelector('[data-testid="sheet-footer"]')!;
    expect(footer.contains(goOnline())).toBe(true);
    expect(footer.contains(notices()[0]!)).toBe(false);
  });

  it('when the button is off because the account is suspended, that is the first notice', async () => {
    await renderScreen(Sheet, { ...props, isIneligible: true });
    expect(notices()[0]!.textContent).toContain(tr('home.ineligible_banner', D));
  });

  // Only an admin suspends (00833), with any balance, and the app is not told why (cross-review c8 of TG-120, R1-04).
  it.each(['es', 'en', 'pt'])('in %s, that notice does not blame the balance', (lng) => {
    const text = i18n.t('driver:home.ineligible_banner', { lng });
    expect(text).toMatch(/suspen/i);
    expect(text).not.toMatch(/saldo|balance|negativ/i);
  });

  // TG-120: the flag comes from driver_cash, a wallet that no recharge credits (00300, 00367). A driver
  // who paid was still suspended, so the notice sends to support and never asks for a payment.
  it.each(['es', 'en', 'pt'])('the suspension notice goes to support and asks for no payment (%s)', async (language) => {
    await act(async () => { await i18n.changeLanguage(language); });
    try {
      await renderScreen(Sheet, { ...props, isIneligible: true });
      const notice = notices()[0]!;
      expect(notice.textContent).toMatch(/soporte|support|suporte/i);
      expect(notice.textContent).not.toMatch(/recarg|top.?up|tricigo\.com/i);
      await press(getButton(i18n.t('driver:home.ineligible_support')));
      expect(router.push).toHaveBeenLastCalledWith('/profile/help');
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });
});

describe('home off shift: "Te desconectamos a las…" leaves when its time is up', () => {
  const USER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Triciclo', role: 'driver', email: null };
  const NOW = Date.parse('2026-12-06T21:00:00Z');
  // The text without its time: "Te desconectamos a las".
  const title = () => tr('home.system_drop_title', { ...D, time: '' }).trim();
  const MINUTE = 60_000;

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    // Notifications allowed: "No vas a recibir avisos de viaje" would be the one notice shown.
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'granted', granted: true, canAskAgain: true } as never,
    );
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    useAuthStore.getState().setUser(USER as never);
    await backend.signIn(USER);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** The system took the driver offline so long ago that the notice has `left` ms. */
  async function homeWithNoticeLeft(left: number) {
    useDriverStore.setState({
      profile: {
        id: '22222222-2222-4222-8222-222222222222', user_id: USER.id, status: 'approved', is_online: false,
        auto_offline_at: new Date(NOW + left - SYSTEM_DROP_NOTICE_MAX_AGE_MS).toISOString(),
      } as never,
      isOnline: false,
      isProfileLoaded: true,
    } as never);
    await renderScreen(HomeScreen);
    expect(screenText()).toContain(title());
  }

  it('with the app open', async () => {
    // Under a minute: the home's own 60 s refreshes do not render it meanwhile.
    await homeWithNoticeLeft(20_000);
    await advance(10_000);
    expect(screenText()).toContain(title());
    await advance(12_000);
    expect(screenText()).not.toContain(title());
    goOnline(); // the rest of the sheet is still there
  });

  it('when the driver comes back to the app, where timers did not run', async () => {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    }) as never);
    await homeWithNoticeLeft(90 * MINUTE);

    vi.setSystemTime(NOW + 91 * MINUTE); // the clock moved, no timer fired
    expect(screenText()).toContain(title());
    await act(async () => { for (const fn of [...listeners]) fn('active'); });
    expect(screenText()).not.toContain(title());
  });
});


describe('home: selected vehicle drawing (TG-104)', { timeout: 30_000 }, () => {
  it.each(['triciclo', 'moto'] as const)('passes the selected %s from the backend to the home sheet', async (type) => {
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [{
      id: '33333333-3333-4333-8333-333333333333',
      driver_id: '22222222-2222-4222-8222-222222222222',
      type, plate_number: 'TEST', has_plate: true, is_active: true,
    }]));
    await backend.signIn(user);
    useAuthStore.getState().setUser(user as never);
    useDriverStore.setState({
      profile: {
        id: '22222222-2222-4222-8222-222222222222', user_id: user.id,
        status: 'approved', is_online: false,
      } as never,
      isOnline: false,
      isProfileLoaded: true,
    });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(document.querySelector(`[aria-label="${tr(`home.offer_vehicle_${type}`, { ns: 'driver' })}"]`)).not.toBeNull());
    expect(document.body.innerHTML).toContain(`vehicles/selection/${type}.png`);
  });
});

describe('the real Home uses reachability without changing the shift', () => {
  it('updates both searching labels on a reachable WiFi with failed Supabase, and disables Connect off shift', async () => {
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    await backend.signIn(user);
    useAuthStore.setState({ user: user as never, isInitialized: true });
    useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: true } as never,
      isOnline: true, isProfileLoaded: true });
    await renderScreen(HomeScreen);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    // The sheet's status pill in words; the header's with an icon and the same words for a screen
    // reader (the text ran off a 360 dp screen, noSignalNotices.screen.test.tsx).
    expect(screenText()).toContain('Sin conexión · reintentando');
    expect([...document.querySelectorAll('[aria-label="Sin conexión · reintentando"]')].some((el) => !el.textContent?.includes('Sin conexión'))).toBe(true);
    expect(screenText()).not.toContain(tr('home.online', D));
    expect(screenText()).not.toContain(tr('home.idle_status', D));
    expect(useDriverStore.getState().isOnline).toBe(true);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    expect(screenText()).toContain(tr('home.idle_status', D));
    await act(async () => { useDriverStore.getState().setOnline(false); for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    expect(isDisabled(goOnline())).toBe(true);
    expect(screenText()).toContain('Necesitas conexión para continuar.');
    await press(goOnline());
    expect(useDriverStore.getState().isOnline).toBe(false);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
  });

  // m3 R2: off shift, the line under "Conectarme" is the one connection notice on the whole home.
  it('m3 R2: off shift without a connection, the full home says it once, and Connect stays off until it returns', async () => {
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    await backend.signIn(user);
    useAuthStore.setState({ user: user as never, isInitialized: true });
    useDriverStore.setState({ profile: { id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: false } as never,
      isOnline: false, isProfileLoaded: true });
    await renderScreen(HomeScreen);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    const alerts = () => notices().map((n) => n.textContent).filter((text) => text === tr('common.connection_required', D));
    expect(alerts()).toHaveLength(1);
    expect(isDisabled(goOnline())).toBe(true);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    expect(alerts()).toHaveLength(0);
    expect(isDisabled(goOnline())).toBe(false);
  });
});
