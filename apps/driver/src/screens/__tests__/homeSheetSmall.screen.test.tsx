// ============================================================
// Driver home sheet on a 320×480 phone (TG-110 m3 B4): the day's numbers are never covered.
//
// 480 pt window, 64 pt tab bar (416 above it), 24 pt status bar + 60 pt header (topInset 84).
// The map keeps 160 pt under the header (its round buttons end there online), so the sheet's
// lowest height is 172 pt. The summary used to need 96 pt and the pinned footer 64 to 120: at rest
// only 20 pt of the summary showed. Now the sheet's lowest height always holds the handle, the
// summary and the action: a compact summary (and one row of actions on a break) where the full one
// would push into the map, and only past that the map gives way.
//
// onLayout does not run in jsdom, so the summary's height is read from its laid-out styles (padding,
// border and every line's lineHeight) and compared with the room the lowest snap leaves it.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { Animated } from 'react-native';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_SHEET_CONTENT_TOP, HOME_SHEET_MIN_MAP_H, homeFooterHeight } from '@/utils/homeSheet';

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: { amount: 4000, trips: 2 }, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: 84, containerHeight: 416,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;
const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);

/** A laid-out block's height from its styles: padding, border and its lines, the way RN stacks them. */
function blockHeight(el: HTMLElement): number {
  const st = getComputedStyle(el);
  const own = px(st.paddingTop) + px(st.paddingBottom) + px(st.borderTopWidth) + px(st.borderBottomWidth);
  if (el.getAttribute('dir') === 'auto') {
    // A text line: its lineHeight, which the component must set (no lineHeight, no size we can trust).
    const lh = px(st.lineHeight);
    expect(lh, `lineHeight of "${el.textContent}"`).toBeGreaterThan(0);
    return own + lh + px(st.marginTop) + px(st.marginBottom);
  }
  const kids = [...el.children] as HTMLElement[];
  const row = st.flexDirection === 'row';
  const sizes = kids.map((k) => blockHeight(k) + (k.getAttribute('dir') === 'auto' ? 0 : px(getComputedStyle(k).marginTop) + px(getComputedStyle(k).marginBottom)));
  return own + (row ? Math.max(0, ...sizes) : sizes.reduce((a, b) => a + b, 0));
}

const summary = () => document.querySelector('[data-testid="home-summary"]') as HTMLElement;
const lowest = () => (JSON.parse((document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement).dataset.snapPoints!) as number[])[0]!;

describe('m3 B4: the lowest sheet shows the whole summary and the action at 320×480', () => {
  it.each([
    ['off shift', {}, false],
    ['off shift, with a last ride', { lastRideEarning: 2210 }, false],
    ['online', { isOnline: true }, true],
    ['online, with a last ride', { isOnline: true, lastRideEarning: 2210 }, true],
    ['on a break', { isOnline: true, isOnBreak: true }, true],
    ['on a break, with a last ride', { isOnline: true, isOnBreak: true, lastRideEarning: 2210 }, true],
  ] as const)('%s', async (_, extra, mapButtons) => {
    const props = { ...base, ...extra } as HomeBottomSheetProps;
    await renderScreen(Sheet, props);
    const footer = homeFooterHeight({ isOnline: props.isOnline, isOnBreak: props.isOnBreak, reachable: true, compact: true });
    const room = lowest() - HOME_SHEET_CONTENT_TOP - footer;
    expect(room, 'room the lowest snap leaves the summary').toBeGreaterThanOrEqual(blockHeight(summary()));
    if (props.lastRideEarning != null) expect(summary().textContent).toContain('2,210');
    // Online the map's round buttons end at the map reserve: the sheet stays below it.
    if (mapButtons) expect(416 - 84 - lowest()).toBeGreaterThanOrEqual(HOME_SHEET_MIN_MAP_H);
  });

  // TG-36: the day could not be read, with or without its trips. «Reintentar» is never under the action.
  it.each([
    ['off shift', {}],
    ['online', { isOnline: true }],
    ['on a break', { isOnline: true, isOnBreak: true }],
  ].flatMap(([name, extra]) => [
    [`${name}, nothing read`, { ...(extra as object), todayEarnings: { amount: null, trips: null } }],
    [`${name}, the trips but not the amount`, { ...(extra as object), todayEarnings: { amount: null, trips: 2 }, lastRideEarning: 2210 }],
  ] as const))('%s: what could not be read and «Reintentar» fit too', async (_, extra) => {
    const props = { ...base, ...extra } as HomeBottomSheetProps;
    for (const containerHeight of [416, 736]) {
      const view = await renderScreen(Sheet, { ...props, containerHeight });
      expect(summary().textContent).toContain(tr('earnings.amount_unread', { ns: 'driver' }));
      expect(summary().textContent).toContain(tr('common.retry', { ns: 'driver' }));
      const variant = summary().getAttribute('data-variant');
      const footer = homeFooterHeight({ isOnline: props.isOnline, isOnBreak: props.isOnBreak, reachable: true, compact: variant === 'compact' });
      const room = lowest() - HOME_SHEET_CONTENT_TOP - footer;
      expect(room, `room the lowest snap leaves the summary at ${containerHeight}`).toBeGreaterThanOrEqual(blockHeight(summary()));
      await view.unmount();
    }
  });

  // 360 × 640 with three-button navigation: the greeting took the place of why «Conectarme» is off.
  it.each([
    ['a short phone, with a notice', 528, true, false],
    ['a short phone, without one', 528, false, true],
    ['a tall phone, with a notice', 688, true, true],
  ])('%s: the greeting (container %i, no credit: %s) shows: %s', async (_, containerHeight, isIneligible, greets) => {
    await renderScreen(Sheet, { ...base, containerHeight, isIneligible });
    expect(screenText()).toContain(tr('home.offline', { ns: 'driver' }));
    expect(screenText().includes(', Triciclo')).toBe(greets);
  });

  it('a big phone keeps the full summary', async () => {
    await renderScreen(Sheet, { ...base, isOnline: true, containerHeight: 736, lastRideEarning: 2210 });
    expect(summary().dataset.variant ?? summary().getAttribute('data-variant')).toBe('full');
  });
});
