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

import { describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { Animated } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_SHEET_HANDLE_H } from '@/utils/homeSheet';

const seen = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }));

vi.mock('@tricigo/ui/DraggableSheet', async () => {
  const { View } = await import('react-native');
  return {
    DraggableSheet: (props: Record<string, unknown>) => {
      seen.props = props;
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

describe('the home sheet sizes its lowest snap from DraggableSheet onFooterHeight (one measurement)', () => {
  it('a footer reported 240 tall is held whole by the lowest snap', async () => {
    await renderScreen(Sheet, base);
    const report = seen.props?.onFooterHeight as ((h: number) => void) | undefined;
    expect(typeof report, 'the home sheet reads the footer height DraggableSheet measures').toBe('function');
    await act(async () => { report!(240); });
    expect(lowest()).toBeGreaterThanOrEqual(HOME_SHEET_HANDLE_H + 240);
  });
});
