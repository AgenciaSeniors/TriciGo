// ============================================================
// Driver home: auto-navigation only counts while "Quedarme aquí" can be pressed (TG-110 B6, round 2).
//
// After ten idle minutes near a busy zone the home counts ten seconds and opens the navigation
// app, unless the driver taps "Quedarme aquí". Round 1 counted while the notice was the sheet's
// chosen one; Codex then opened the navigation with the driver on another tab (tabs stay mounted)
// and on a 480 pt screen where the sheet's height cap left the action below the footer. Now the
// countdown and its cancel action sit in the sheet's pinned footer, and the ten seconds run only
// while the home tab is focused, the app is in the foreground and the notice is the chosen one.
// ============================================================

import { act } from 'react';
import { AppState, Dimensions } from 'react-native';
import * as Notifications from 'expo-notifications';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { blurScreens, refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';
import { openNavigation } from '@/utils/navigation';
import HomeScreen from '../../../app/(tabs)/index';
import { UpdateAvailableSheet } from '@/components/UpdateAvailableSheet';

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
// A busy zone near the driver (intensity over 0.7 makes it a hot zone).
vi.mock('@/hooks/useDemandHotspots', () => ({
  useDemandHotspots: () => HOTSPOTS,
}));
vi.mock('@/utils/navigation', async (orig) => ({
  ...(await orig<typeof import('@/utils/navigation')>()),
  openNavigation: vi.fn(async () => undefined),
}));
const HOTSPOTS = [{ lat: 23.1, lng: -82.3, intensity: 0.9, count: 6 }];

const D = { ns: 'driver' };
const now = Date.parse('2026-12-18T13:00:00Z');
const minute = 60_000;
const stay = () => tr('home.stay_here', D);
const footer = () => document.querySelector('[data-testid="sheet-footer"]') as HTMLElement | null;
const countdownText = (s: number) => tr('home.high_demand_zone', { ...D, seconds: s });
const inFooter = (text: string) => !!footer()?.textContent?.includes(text);

function captureAppState() {
  const listeners = new Set<(state: string) => void>();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  }) as never);
  return (state: string) => act(async () => { for (const fn of [...listeners]) fn(state); });
}

async function showIdleOnline(opts: { notifications?: 'granted' | 'denied'; windowH?: number; statusBar?: number; withUpdateSheet?: boolean } = {}) {
  vi.useFakeTimers({ now });
  const emit = captureAppState();
  if (opts.statusBar) setSafeAreaInsets({ top: opts.statusBar });
  if (opts.windowH) {
    const real = Dimensions.get.bind(Dimensions);
    vi.spyOn(Dimensions, 'get').mockImplementation(((dim: 'window' | 'screen') => ({ ...real(dim), height: opts.windowH, width: 320 })) as never);
  }
  const granted = (opts.notifications ?? 'granted') === 'granted';
  vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
    { status: granted ? 'granted' : 'denied', granted, canAskAgain: false } as never,
  );
  const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
  const profile = {
    id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: true,
  };
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile]));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // m3 B5: a newer store version, so the update sheet the tab layout mounts shows.
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req,
    opts.withUpdateSheet && req.path.includes('driver_latest_version') ? [{ value: '9.0.0' }] : []));
  await backend.signIn(user);
  useAuthStore.getState().setUser(user as never);
  useDriverStore.setState({ profile: profile as never, isOnline: true, isProfileLoaded: true });
  useLocationStore.setState({ latitude: 23.11, longitude: -82.31 } as never);
  await renderScreen(opts.withUpdateSheet ? HomeWithTabLayoutSheets : HomeScreen);
  return emit;
}

/** The home with the update sheet the tab layout mounts over it ((tabs)/_layout.tsx). */
function HomeWithTabLayoutSheets() {
  return (
    <>
      <HomeScreen />
      <UpdateAvailableSheet />
    </>
  );
}

/** Ten idle minutes: the hot zone is found and the ten-second countdown starts. */
async function idleTenMinutes() {
  for (let i = 0; i < 10; i += 1) await advance(minute);
  await advance(0);
}

async function seconds(n: number) {
  for (let i = 0; i < n; i += 1) await advance(1000);
}

describe('B6: the auto-navigation countdown runs only while "Quedarme aquí" can be pressed', { timeout: 60_000 }, () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.mocked(openNavigation).mockClear();
  });

  it('home focused, foreground, notice shown: "Quedarme aquí" is in the pinned footer and fires after 10 s', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    expect(inFooter(stay())).toBe(true);
    expect(inFooter(countdownText(10))).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    expect(inFooter(stay())).toBe(true);
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
    expect(openNavigation).toHaveBeenCalledWith(23.1, -82.3);
  });

  it('"Quedarme aquí" in the footer cancels it', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    await press(getButton(stay()));
    await seconds(15);
    expect(openNavigation).not.toHaveBeenCalled();
    expect(inFooter(stay())).toBe(false);
  });

  it('on another tab before the countdown: nothing counts until the home is back, then ten full seconds', async () => {
    await showIdleOnline();
    await act(async () => { blurScreens(); });
    await idleTenMinutes();
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    await act(async () => { refocusScreens(); });
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('a tab change during the countdown restarts it', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    await seconds(6);
    await act(async () => { blurScreens(); });
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    await act(async () => { refocusScreens(); });
    expect(inFooter(countdownText(10))).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('the app in the background during the countdown: it stops, and restarts on return', async () => {
    const emit = await showIdleOnline();
    await idleTenMinutes();
    await seconds(6);
    await emit('background');
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    await emit('active');
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('a priority notice before the countdown: the footer shows no countdown and nothing fires', async () => {
    await showIdleOnline({ notifications: 'denied' });
    await idleTenMinutes();
    await seconds(30);
    expect(inFooter(stay())).toBe(false);
    expect(openNavigation).not.toHaveBeenCalled();
  });

  it('a priority notice during the countdown: it stops and leaves the footer; back to ten seconds when it goes', async () => {
    const emit = await showIdleOnline();
    await idleTenMinutes();
    await seconds(6);
    // Notifications turned off in the phone's settings: the home re-reads them on 'active'.
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'denied', granted: false, canAskAgain: false } as never,
    );
    await emit('active');
    await advance(0);
    expect(inFooter(stay())).toBe(false);
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    vi.mocked(Notifications.getPermissionsAsync).mockResolvedValue(
      { status: 'granted', granted: true, canAskAgain: true } as never,
    );
    await emit('active');
    await advance(0);
    expect(inFooter(countdownText(10))).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('the only "Quedarme aquí" is the footer one: scrolling the content never hides it', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    const button = getButton(stay());
    expect(footer()!.contains(button)).toBe(true);
  });

  // m2 round 1, B5. onLayout does not run here; since m3 round 2 B4 the home sizes its container
  // on the window less the tab bar (64 pt plus the bottom safe area), which is what onLayout reports
  // on a phone: 480 → 416, 560 → 496, with a 24 pt status bar.
  const summary = () => document.querySelector('[data-testid="home-summary"]') as HTMLElement | null;

  it('320×480 with tab bar and status bar: the countdown would hide the summary, so auto-navigation waits', async () => {
    await showIdleOnline({ windowH: 480, statusBar: 24 });
    await idleTenMinutes();
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    expect(inFooter(stay())).toBe(false);
    // The day's numbers are still there, and the state's action is the footer.
    expect(summary()?.textContent).toContain(tr('wallet.balance_label', D));
    expect(footer()?.textContent).toContain(tr('home.disconnect', D));
    // The sheet never covers the map reserve.
    const points = JSON.parse((document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement).dataset.snapPoints!) as number[];
    for (const p of points) expect(416 - 84 - p).toBeGreaterThanOrEqual(160);
  });

  it('a medium screen (560 pt): the one-row countdown with "Quedarme aquí" in the footer, and it fires after 10 s', async () => {
    await showIdleOnline({ windowH: 560, statusBar: 24 });
    await idleTenMinutes();
    expect(footer()!.querySelector('#home-auto-nav-compact')).not.toBeNull();
    expect(inFooter(stay())).toBe(true);
    expect(summary()?.textContent).toContain(tr('wallet.balance_label', D));
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('a medium screen: "Quedarme aquí" in the one-row countdown cancels it', async () => {
    await showIdleOnline({ windowH: 560, statusBar: 24 });
    await idleTenMinutes();
    await press(getButton(stay()));
    await seconds(15);
    expect(openNavigation).not.toHaveBeenCalled();
  });

  // m2 round 1, B4: the "Sugerir lugar nuevo" form is a Modal over the whole home. It keeps the
  // notice, the focus and the app state as they were, but "Quedarme aquí" cannot be pressed.
  const suggest = () => getButton(tr('home.suggest_poi', D));
  const formCancel = () => getButton(tr('cancel', { ns: 'common' }));
  const formOpen = () => !!document.querySelector('[aria-modal="true"]');

  it('m2 B4: the suggest-a-place form open before the countdown: nothing fires until it closes, then ten full seconds', async () => {
    await showIdleOnline();
    await press(suggest());
    expect(formOpen()).toBe(true);
    await idleTenMinutes();
    await seconds(30);
    expect(openNavigation).not.toHaveBeenCalled();
    await press(formCancel());
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  it('m2 B4: the form opened during the countdown stops it; closed, ten full seconds again', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    await seconds(4);
    await press(suggest());
    await seconds(15);
    expect(openNavigation).not.toHaveBeenCalled();
    await press(formCancel());
    expect(inFooter(countdownText(10))).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  // TG-8 made the header's language menu a sheet over the whole home.
  it('the language sheet opened during the countdown stops it; closed, ten full seconds again', async () => {
    await showIdleOnline();
    await idleTenMinutes();
    await seconds(4);
    await press(getButton(`${tr('onboarding.language', D)}, ES`));
    await seconds(15);
    expect(openNavigation).not.toHaveBeenCalled();
    await press(getButton(tr('close', { ns: 'common' })));
    expect(inFooter(countdownText(10))).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });

  // m3 B5: the update sheet the tab layout mounts is a native Modal over the whole home. While it
  // is up, "Quedarme aquí" cannot be pressed: nothing counts; dismissed, ten full seconds again.
  const updateOpen = () => screenText().includes(tr('update.available_title', { ns: 'common' }));
  it('m3 B5: the update sheet open past the deadline: no navigation; dismissed, ten full seconds', async () => {
    await showIdleOnline({ withUpdateSheet: true });
    await advance(3000);
    expect(updateOpen()).toBe(true);
    await idleTenMinutes();
    await seconds(10);
    expect(updateOpen()).toBe(true);
    expect(openNavigation).not.toHaveBeenCalled();
    await press(getButton(tr('update.later_button', { ns: 'common' })));
    expect(updateOpen()).toBe(false);
    expect(inFooter(countdownText(10))).toBe(true);
    expect(inFooter(stay())).toBe(true);
    await seconds(9);
    expect(openNavigation).not.toHaveBeenCalled();
    await seconds(1);
    expect(openNavigation).toHaveBeenCalledTimes(1);
  });
});
