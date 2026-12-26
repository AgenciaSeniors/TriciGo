// ============================================================
// Driver home sheet: the pinned footer has one measurement (TG-110 m3 B4 after TG-160).
//
// DraggableSheet measures its pinned footer (padding and safe area included) and reports it with
// onFooterHeight (TG-160, the trip sheet). The home sheet sizes its lowest snap point from the same
// number, so the trip sheet and the home sheet read one measurement instead of the home wrapping
// the action in an onLayout of its own. onLayout does not run in jsdom: the sheet is replaced here
// by a stand-in that records its props, and the test reports a footer height the way the real
// DraggableSheet would (a footer grown by larger text at 320×480).
// ============================================================

import { afterEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { Animated, Dimensions } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_SHEET_HANDLE_H, HOME_SHEET_MIN_MAP_H } from '@/utils/homeSheet';

const seen = vi.hoisted(() => ({ props: null as null | Record<string, unknown>, lowest: [] as number[] }));

vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return {
    DraggableSheet: (props: Record<string, unknown>) => {
      seen.props = props;
      const [low] = props.snapPoints as number[];
      if (seen.lowest.at(-1) !== low) seen.lowest.push(low!);
      return (
        <View testID="bottom-sheet">
          {props.children as React.ReactNode}
          {props.footer as React.ReactNode}
        </View>
      );
    },
  };
});

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: true, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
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
const lowest = () => (seen.props!.snapPoints as number[])[0]!;
installFakeLayout();
afterEach(() => { vi.restoreAllMocks(); });

describe('the home sheet sizes its lowest snap from DraggableSheet onFooterHeight (one measurement)', () => {
  it('a footer reported 240 tall is held whole by the lowest snap', async () => {
    await renderScreen(Sheet, base);
    const report = seen.props?.onFooterHeight as ((h: number) => void) | undefined;
    expect(typeof report, 'the home sheet reads the footer height DraggableSheet measures').toBe('function');
    await act(async () => { report!(240); });
    expect(lowest()).toBeGreaterThanOrEqual(HOME_SHEET_HANDLE_H + 240);
  });
});

// TG-100. Seen on Android at 320 wide with 200 % text: 2 of 3 openings left the sheet below the screen.
// Its height went 242, 276, 377, because the summary came out taller than declared. Android grows large
// text less the bigger it is, so no estimate is exact: the height waits for every measure.
describe('the measures arrive one by one while the sheet opens', () => {
  const SUMMARY = 122, CONTENT = 233, FOOTER = 122;
  const measure = {
    summary: () => layoutView(document.querySelector('[data-testid="home-summary"]')!.parentElement!, { y: 0, height: SUMMARY }),
    content: () => layoutView(document.querySelector('[data-testid="home-summary"]')!.parentElement!.parentElement!, { y: 4, height: CONTENT }),
    footer: async () => { (seen.props!.onFooterHeight as (h: number) => void)(FOOTER); },
  };
  it.each([
    [['summary', 'content', 'footer']], [['content', 'summary', 'footer']], [['footer', 'summary', 'content']],
    [['summary', 'footer', 'content']], [['footer', 'content', 'summary']], [['content', 'footer', 'summary']],
  ] as const)('%o: the lowest height changes once', async (order) => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 686, scale: 2, fontScale: 2 });
    seen.lowest = [];
    await renderScreen(Sheet, { ...base, containerHeight: 622 });
    for (const part of order) await act(async () => { await measure[part](); });
    expect(seen.lowest, 'every height the sheet was given').toHaveLength(2);
    // All that fits over the map reserve, less the pixel the other height needs.
    expect(lowest()).toBe(622 - 84 - HOME_SHEET_MIN_MAP_H - 1);
  });
});
