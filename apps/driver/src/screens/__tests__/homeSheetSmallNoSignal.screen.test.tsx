// ============================================================
// Driver home sheet on a 320×480 phone without signal (TG-110 m3 B4 with TG-113).
//
// TG-113 put its no-signal notices in the sheet: «Sin conexión · reintentando» on a break, and what
// is left of a trip or an offer (a close with no answer, an accept that failed) before the one
// notice. They must not cover the day's numbers nor push the pinned action away: they sit after the
// summary, so the lowest snap (which always holds the handle, the summary and the footer) still
// shows the figures, and what does not fit scrolls. The footer counts the line under «Conectarme».
//
// onLayout does not run in jsdom, so the summary's height is read from its laid-out styles, as in
// homeSheetSmall.screen.test.tsx. The bottom insets are the tab bar's: 480 − 64 − bottom.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Animated } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';

const network = vi.hoisted(() => ({ listeners: new Set<(s: { isConnected: boolean; isInternetReachable: boolean }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: (fn: (s: { isConnected: boolean; isInternetReachable: boolean }) => void) => {
      network.listeners.add(fn); return () => network.listeners.delete(fn);
    },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { TripNotice } from '@/components/trip/TripNotice';
import {
  HOME_SHEET_CONTENT_TOP, HOME_SHEET_MIN_MAP_H, homeFooterHeight, homeMapControlsLayout, homeSheetMustShow,
  homeSheetSnapPoints, homeSummaryHeight,
} from '@/utils/homeSheet';

const D = { ns: 'driver' };
const FEEDBACK = 'No pudimos confirmar el cierre del viaje.';
const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: { amount: 4000, trips: 2 }, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: 2210, topInset: 84, containerHeight: 416,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
  tripFeedback: <TripNotice surface="home" tone="danger" alert text={FEEDBACK} style={{ marginBottom: 10 }} />,
};
const Sheet = (p: HomeBottomSheetProps) => <HomeBottomSheet {...p} />;
const px = (v: string) => (v.endsWith('px') ? parseFloat(v) : 0);

function blockHeight(el: HTMLElement): number {
  const st = getComputedStyle(el);
  const own = px(st.paddingTop) + px(st.paddingBottom) + px(st.borderTopWidth) + px(st.borderBottomWidth);
  if (el.getAttribute('dir') === 'auto') {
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
const leaf = (text: string) => [...document.querySelectorAll('*')].find((el) => !el.children.length && el.textContent === text) as HTMLElement | undefined;
/** a comes before b in the sheet (so b scrolls, never a). */
const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const setNet = (up: boolean) => act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: up }); });

beforeEach(async () => { await setNet(true); });

describe('m3 B4 with TG-113: at 320×480 without signal the notices never cover the figures or the action', () => {
  const states = [
    ['off shift', {}],
    ['online', { isOnline: true }],
    ['on a break', { isOnline: true, isOnBreak: true }],
  ] as const;
  const cases = [0, 24, 48].flatMap((bottom) => states.map(([name, extra]) => [`bottom ${bottom}, ${name}`, bottom, extra] as const));

  it.each(cases)('%s', async (_, bottom, extra) => {
    const containerHeight = 480 - 64 - bottom;
    const props = { ...base, ...extra, containerHeight } as HomeBottomSheetProps;
    await renderScreen(Sheet, props);
    await setNet(false);

    // The no-signal notices are on the sheet.
    const feedback = leaf(FEEDBACK);
    expect(feedback, 'the trip feedback is in the sheet').toBeDefined();
    if (props.isOnBreak) expect(leaf(tr('home.reconnecting', D)), 'the break says it is reconnecting').toBeDefined();
    if (!props.isOnline) expect(leaf(tr('common.connection_required', D)), 'the line under «Conectarme»').toBeDefined();

    // They come after the day's numbers, so the lowest snap shows the figures first.
    expect(before(summary(), feedback!)).toBe(true);
    if (props.isOnBreak) expect(before(summary(), leaf(tr('home.reconnecting', D))!)).toBe(true);

    // The lowest snap holds the whole summary and the pinned footer without signal.
    const footer = homeFooterHeight({ isOnline: props.isOnline, isOnBreak: props.isOnBreak, reachable: false, compact: true });
    expect(lowest() - HOME_SHEET_CONTENT_TOP - footer, 'room the lowest snap leaves the summary').toBeGreaterThanOrEqual(blockHeight(summary()));
    expect(summary().textContent).toContain('2,210');
  });

  it.each([0, 24, 48])('bottom %i: however tall the notices make the sheet, the figures and action stay and the map buttons sit above it', (bottom) => {
    // What the sheet does on a phone once it measures a peek grown by the notices (onLayout).
    const containerH = 480 - 64 - bottom;
    for (const state of [{ isOnline: false, isOnBreak: false }, { isOnline: true, isOnBreak: false }, { isOnline: true, isOnBreak: true }]) {
      const footerH = homeFooterHeight({ ...state, reachable: false, compact: true });
      const mustShowH = homeSheetMustShow({ summaryH: homeSummaryHeight('compact', true), footerH });
      for (const peekH of [0, 150, 300, 2000]) {
        const [low] = homeSheetSnapPoints({ containerH, topInset: 84, peekH, footerH, mustShowH });
        expect(low!).toBeGreaterThanOrEqual(mustShowH);
        if (mustShowH <= containerH - 84 - HOME_SHEET_MIN_MAP_H) expect(containerH - 84 - low!).toBeGreaterThanOrEqual(HOME_SHEET_MIN_MAP_H);
        const { tops } = homeMapControlsLayout({ safeTop: 24, sheetTop: containerH - low!, shown: { popular: true, simple: true, suggest: true, preview: false } });
        for (const top of Object.values(tops)) expect(top! + 44).toBeLessThanOrEqual(containerH - low!);
      }
    }
  });
});
