// ============================================================
// Driver home off shift (app/(tabs)/index.tsx): "Conectarme" and the notices
// (TG-96 points 18 and 19).
//
// 18. The sheet opens at 45 % and the notices were above "Conectarme": with
//     three of them the button was out of sight. The button now comes first,
//     however many notices there are.
// 19. "Te desconectamos a las…" lasts 3 hours, but nothing looked at the clock
//     again: it stayed until something else made the screen render.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Animated, AppState } from 'react-native';
import { advance, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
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
function goOnline(): Element {
  const hits = document.querySelectorAll(`[role="switch"][aria-label="${tr('home.go_online', D)}"]`);
  expect(hits).toHaveLength(1);
  return hits[0]!;
}
/** Every notice on screen, in order. */
const notices = () => [...document.querySelectorAll('[role="alert"]')];
const comesBefore = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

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

  it('every notice at once comes after the button', async () => {
    await renderScreen(Sheet, { ...props, isIneligible: true });
    expect(notices()).toHaveLength(8);
    for (const notice of notices()) {
      expect(comesBefore(goOnline(), notice), notice.textContent ?? '').toBe(true);
    }
  });

  it('when the button is off for lack of balance, the reason is the first notice', async () => {
    await renderScreen(Sheet, { ...props, isIneligible: true });
    expect(notices()[0]!.textContent).toContain(tr('home.ineligible_banner', D));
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

describe('home: a shift waiting for rides counts as online time (TG-12)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ['es', 'Llevas 6 h en línea', 'Llevas 10 h en línea. Para por seguridad', 'Tomar descanso'],
    ['en', '6 hours online', '10 hours online. Stop for safety', 'Take a break'],
    ['pt', 'Você está online há 6 h', 'Você está online há 10 h. Pare por segurança', 'Fazer uma pausa'],
  ])('%s: both reminders name time online, even with zero trips', async (lng, soft, firm, action) => {
    const now = Date.parse('2026-12-18T13:00:00Z');
    const minute = 60_000;
    vi.useFakeTimers({ now });
    await i18n.changeLanguage(lng);
    const user = { id: '11111111-1111-4111-8111-111111111111', full_name: 'QA Driver', role: 'driver' };
    const profile = {
      id: '22222222-2222-4222-8222-222222222222', user_id: user.id, status: 'approved', is_online: true,
    };
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [profile]));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rpc/get_active_work_session', () => json([{
      started_at: new Date(now - 359 * minute).toISOString(), minutes_online: 359,
    }]));
    await backend.signIn(user);
    useAuthStore.getState().setUser(user as never);
    useDriverStore.setState({ profile: profile as never, isOnline: true, isProfileLoaded: true });
    await renderScreen(HomeScreen);
    expect(screenText()).not.toContain(action);

    await advance(minute);
    expect(screenText()).toContain(soft);
    expect(screenText()).toContain(action);

    // Skip four hours of polling and check the ticks on either side of ten hours.
    vi.setSystemTime(now + 239 * minute);
    await advance(minute);
    expect(screenText()).not.toContain(firm);
    expect(screenText()).toContain(action);

    await advance(minute);
    expect(screenText()).toContain(firm);
    expect(screenText()).toContain(action);
    expect(screenText()).not.toContain(soft);

    await press(getButton(action));
    expect(screenText()).not.toContain(firm);
    expect(screenText()).not.toContain(action);
  });
});
