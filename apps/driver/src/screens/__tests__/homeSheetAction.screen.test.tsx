// ============================================================
// Driver home sheet (TG-110 points 1 and 2).
//
// 1. "Conectarme" out of view: under the greeting and the notices, at a fixed 45 %
//    of the screen, with the top of the sheet under the header. Now the action of
//    each state is pinned to the bottom of the sheet (in view at every height), the
//    sheet stops under the header and its heights are measured pixels.
// 2. The credit was not on the home, and online "HOY" was cut by the tab bar. Now
//    the TriciCoin balance and today's earnings open the sheet, online and offline,
//    with "+2.210 CUP" for the ride just closed when the server stands behind it.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { Animated } from 'react-native';
import { formatCUP } from '@tricigo/utils';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';

const D = { ns: 'driver' };
const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: 84, containerHeight: 736,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;

const footer = () => document.querySelector('[data-testid="sheet-footer"]') as HTMLElement | null;
const summary = () => document.querySelector('[data-testid="home-summary"]') as HTMLElement | null;
const sheet = () => document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;
const labelled = (root: Element, label: string) => root.querySelector(`[aria-label="${label}"]`);

describe('home sheet: the action of each state is pinned in view', () => {
  it('offline: "Conectarme", even with a notice', async () => {
    await renderScreen(Sheet, { ...base, systemDropTime: '16:50', notificationsBlocked: true });
    expect(footer()).not.toBeNull();
    expect(labelled(footer()!, tr('home.go_online', D))).not.toBeNull();
  });

  it('online: "Pausar" and "Desconectar"', async () => {
    await renderScreen(Sheet, { ...base, isOnline: true });
    expect(labelled(footer()!, tr('home.pause', D))).not.toBeNull();
    expect(labelled(footer()!, tr('home.disconnect', D))).not.toBeNull();
  });

  it('on a break: "Reanudar trabajo"', async () => {
    await renderScreen(Sheet, { ...base, isOnline: true, isOnBreak: true });
    expect(labelled(footer()!, tr('home.resume_work', D))).not.toBeNull();
  });

  it.each([
    ['home.go_online', { isOnline: false }],
    ['home.resume_work', { isOnline: true, isOnBreak: true }],
    ['home.resume_work', { isOnline: true, isOnBreak: true, containerHeight: 480 }],
  ] as const)('the orange button writes %s in the dark ink of the orange surfaces (%o)', async (key, state) => {
    await renderScreen(Sheet, { ...base, ...state });
    const button = labelled(footer()!, tr(key, D))!;
    const label = Array.from(button.querySelectorAll('*')).find((el) => el.children.length === 0 && el.textContent === tr(key, D))!;
    expect(getComputedStyle(label).color).toBe('rgb(17, 17, 17)');
  });

  it('stops under the header, with heights in pixels', async () => {
    await renderScreen(Sheet, base);
    expect(sheet().dataset.topInset).toBe('84');
    const points = JSON.parse(sheet().dataset.snapPoints!) as unknown[];
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) expect(typeof p).toBe('number');
  });

  it('reports its height for the camera and the recenter button', async () => {
    const onSheetHeight = vi.fn();
    await renderScreen(Sheet, { ...base, onSheetHeight });
    expect(onSheetHeight).toHaveBeenCalled();
    expect(onSheetHeight.mock.lastCall![0]).toBeGreaterThan(0);
  });
  // Coming back from the background: homeSheetGeometry.screen.test.tsx (B5).
});

describe('home sheet: the credit and today\'s earnings open it', () => {
  it.each([
    ['offline', false, false],
    ['online', true, false],
    ['on a break', true, true],
  ] as const)('%s', async (_, isOnline, isOnBreak) => {
    await renderScreen(Sheet, { ...base, isOnline, isOnBreak });
    const box = summary();
    expect(box).not.toBeNull();
    expect(box!.textContent).toContain(tr('wallet.balance_label', D));
    expect(box!.textContent).toContain(formatCUP(5000));
    expect(box!.textContent).toContain(formatCUP(4420));
    expect(box!.textContent).toContain(tr('home.trips_count_other', { ...D, count: 2 }));
    // First on the sheet: before the state line, the notice and the rest.
    const first = sheet().querySelector('[data-testid="home-summary"], [role="alert"], [role="switch"]');
    expect(first).toBe(box);
  });

  it('a balance not read yet shows a dash, not 0', async () => {
    await renderScreen(Sheet, { ...base, credit: null });
    expect(summary()!.textContent).toContain(`${tr('wallet.balance_label', D)}—${tr('home.today', D)}`);
  });

  it('"+2.210 CUP" for the ride just closed, and nothing without a reliable figure', async () => {
    const view = await renderScreen(Sheet, { ...base, isOnline: true, lastRideEarning: 2210 });
    expect(summary()!.textContent).toContain(tr('home.last_ride_earning', { ...D, amount: formatCUP(2210) }));
    await view.unmount();
    await renderScreen(Sheet, { ...base, isOnline: true, lastRideEarning: null });
    expect(summary()!.textContent).not.toContain('+');
  });
});
