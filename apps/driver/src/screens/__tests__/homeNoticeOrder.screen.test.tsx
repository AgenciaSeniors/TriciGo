// ============================================================
// Driver home: which single notice wins when two are on (TG-110 round 1: B6, B7, B8, R3).
//
// - B7: online with no position, dispatch cannot see the driver; notifications off only lose the
//   push (offers still come by read and Realtime). The missing location, with its Retry, wins.
// - B8: off shift without connection, "Conectarme" is off and the footer says why (TG-113). No
//   second notice beside it; once the connection is back, the next notice shows.
// - R3: the "Te desconectamos a las…" notice expires in three hours; it is not left behind the
//   notifications notice, which never goes away by itself.
// - B6: the sheet reports which notice it shows, so the auto-navigation countdown only runs while
//   its own notice (with "Quedarme aquí") is the one on screen.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Animated } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const network = vi.hoisted(() => ({
  listeners: new Set<(s: { isConnected: boolean; isInternetReachable: boolean | null }) => void>(),
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: (fn: (s: { isConnected: boolean; isInternetReachable: boolean | null }) => void) => {
      network.listeners.add(fn); return () => network.listeners.delete(fn);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { autoNavStep, AUTO_NAV_SECONDS } from '@/utils/homeNotice';

const D = { ns: 'driver' };
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent ?? '');
const setNet = (up: boolean) => act(async () => {
  for (const fn of network.listeners) fn({ isConnected: up, isInternetReachable: up });
});

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 0, trips: 0 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;

beforeEach(async () => { await setNet(true); });

describe('B7: online without a position, the location notice wins over notifications', () => {
  it('shows "No vas a recibir viajes" with Retry, then notifications once the position is back', async () => {
    const props = { ...base, isOnline: true, notificationsBlocked: true, locationMissing: 'missing' as const, onRetryLocation: vi.fn() };
    const view = await renderScreen(Sheet, props);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).toContain(tr('home.location_unavailable_title', D));
    expect(alerts()[0]).toContain(tr('home.location_unavailable_action', D));
    await view.unmount();
    await renderScreen(Sheet, { ...props, locationMissing: null });
    expect(alerts()).toEqual([expect.stringContaining(tr('home.notifications_blocked_title', D))]);
  });
});

describe('B8: off shift without connection, only the connection notice', () => {
  it.each([
    ['notifications blocked', { notificationsBlocked: true }],
    ['no credit', { isIneligible: true }],
    ['a system drop', { systemDropTime: '16:50' }],
  ] as const)('with %s: one alert, the connection one, and "Conectarme" off', async (_, extra) => {
    await setNet(false);
    await renderScreen(Sheet, { ...base, ...extra });
    expect(alerts()).toEqual([tr('common.connection_required', D)]);
    const cta = document.querySelector('[role="switch"]') as HTMLElement;
    expect(cta.getAttribute('aria-disabled')).toBe('true');
    // The connection comes back: the next notice shows.
    await setNet(true);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0]).not.toBe(tr('common.connection_required', D));
  });
});

describe('R3: the system drop is not hidden behind notifications', () => {
  it('off shift, notifications blocked and a system drop: the drop shows (dismissible), then notifications', async () => {
    const view = await renderScreen(Sheet, { ...base, notificationsBlocked: true, systemDropTime: '16:50' });
    expect(alerts()).toEqual([expect.stringContaining(tr('home.system_drop_title', { ...D, time: '16:50' }))]);
    await view.unmount();
    await renderScreen(Sheet, { ...base, notificationsBlocked: true, systemDropTime: null });
    expect(alerts()).toEqual([expect.stringContaining(tr('home.notifications_blocked_title', D))]);
  });
});

describe('B7 (m2): an active offer pause shows before notifications and the selfie', () => {
  it('online with credit and a position: the pause shows first; when it ends, notifications', async () => {
    const props = {
      ...base, isOnline: true, notificationsBlocked: true, needsSelfieCheck: true, offerPauseTime: '17:30',
    };
    const view = await renderScreen(Sheet, props);
    expect(alerts()).toEqual([expect.stringContaining(tr('home.offer_pause_title', { ...D, time: '17:30' }))]);
    // The pause expires (the hook sets the time back to null): the next notice that applies.
    await view.unmount();
    await renderScreen(Sheet, { ...props, offerPauseTime: null });
    expect(alerts()).toEqual([expect.stringContaining(tr('home.notifications_blocked_title', D))]);
  });

  it('off shift, a pause still shows before notifications (he connects into no offers)', async () => {
    await renderScreen(Sheet, { ...base, notificationsBlocked: true, offerPauseTime: '17:30' });
    expect(alerts()).toEqual([expect.stringContaining(tr('home.offer_pause_title', { ...D, time: '17:30' }))]);
  });
});

describe('B6: the auto-navigation countdown only runs while its notice is shown', () => {
  const zone = { lat: 23.1, lng: -82.3, distance: 2 };
  it('the sheet reports the notice it shows', async () => {
    const onNoticeShown = vi.fn();
    const view = await renderScreen(Sheet, {
      ...base, isOnline: true, notificationsBlocked: true, navCountdown: 10, nearestHotZone: zone, onNoticeShown,
    });
    expect(onNoticeShown).toHaveBeenLastCalledWith('notifications');
    await view.unmount();
    await renderScreen(Sheet, { ...base, isOnline: true, navCountdown: 10, nearestHotZone: zone, onNoticeShown });
    expect(onNoticeShown).toHaveBeenLastCalledWith('autoNav');
  });

  it('hidden, it stays at the full countdown and never fires; shown, it counts down and fires at the end', () => {
    let seconds: number | null = AUTO_NAV_SECONDS;
    for (let i = 0; i < 30; i += 1) {
      const step = autoNavStep(seconds, false);
      expect(step.fire).toBe(false);
      seconds = step.next;
    }
    expect(seconds).toBe(AUTO_NAV_SECONDS);
    expect(autoNavStep(4, false)).toEqual({ next: AUTO_NAV_SECONDS, fire: false });
    let fired = 0;
    for (let i = 0; i < AUTO_NAV_SECONDS; i += 1) {
      const step = autoNavStep(seconds, true);
      if (step.fire) fired += 1;
      seconds = step.next;
    }
    expect(fired).toBe(1);
    expect(seconds).toBeNull();
    expect(autoNavStep(null, true)).toEqual({ next: null, fire: false });
  });
});
