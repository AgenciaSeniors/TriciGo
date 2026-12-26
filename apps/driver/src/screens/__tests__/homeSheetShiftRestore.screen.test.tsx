// ============================================================
// Driver home sheet: a shift change opens it at its lowest height (TG-110 B5, round 2).
//
// Back from the background, the sheet is mounted again at the index the driver left it (B5).
// That index was kept with the shift it was taken in, and a shift change only reset the live
// index: going online and then offline again matched the old shift and reopened the sheet at
// the old restored index (Codex: [250, 492] → index 1 / 492 after collapse, online, offline).
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import React, { act, useState } from 'react';
import { Animated, AppState, View } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';

// The real sheet's gorhom stand-in does not report drags; this one records what the home sheet
// passes and lets the test play the driver's drag through onChange.
type Mounted = { instance: number; initialIndex: number; points: number[]; onChange?: (i: number) => void };
const mounts: Mounted[] = [];
vi.mock('@tricigo/ui/DraggableSheet', () => {
  let instances = 0;
  function DraggableSheet(p: { snapPoints: number[]; initialIndex?: number; onChange?: (i: number) => void; children?: React.ReactNode; footer?: React.ReactNode }) {
    const [instance] = useState(() => {
      const n = ++instances;
      mounts.push({ instance: n, initialIndex: p.initialIndex ?? 0, points: p.snapPoints, onChange: p.onChange });
      return n;
    });
    const mine = mounts.find((m) => m.instance === instance)!;
    mine.points = p.snapPoints;
    mine.onChange = p.onChange;
    return <View testID="bottom-sheet">{p.children}{p.footer}</View>;
  }
  return { DraggableSheet };
});

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { homeSheetHeightAt } from '@/utils/homeSheet';

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: 84, containerHeight: 900,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};

let setOnline: (v: boolean) => void = () => undefined;
const heights: number[] = [];
function Host() {
  const [isOnline, set] = useState(false);
  setOnline = set;
  return <HomeBottomSheet {...base} isOnline={isOnline} onSheetHeight={(h) => heights.push(h)} />;
}

function captureAppState() {
  const listeners = new Set<(state: string) => void>();
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
    listeners.add(fn);
    return { remove: () => listeners.delete(fn) };
  }) as never);
  return (state: string) => act(async () => { for (const fn of [...listeners]) fn(state); });
}

const last = (): Mounted => mounts[mounts.length - 1]!;

describe('B5: a shift change after a foreground restore opens the sheet at its lowest height', () => {
  it('expanded, restored, collapsed by hand, online, offline → index 0 and the lowest height', async () => {
    const emit = captureAppState();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(5_000_000);
    await renderScreen(Host);
    expect(last().initialIndex).toBe(0);
    const points = last().points;
    expect(points.length).toBe(2);

    // The driver expands the sheet.
    await act(async () => { last().onChange?.(1); });
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 1));

    // Three seconds in the background: a new sheet at index 1.
    await emit('background');
    now.mockReturnValue(5_003_000);
    await emit('active');
    expect(mounts.length).toBe(2);
    expect(last().initialIndex).toBe(1);
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 1));

    // Collapsed by hand.
    await act(async () => { last().onChange?.(0); });
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 0));

    // Online: a new sheet at its lowest height.
    await act(async () => { setOnline(true); });
    expect(mounts.length).toBe(3);
    expect(last().initialIndex).toBe(0);
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 0));

    // Offline again: still the lowest height, never the old restored index.
    await act(async () => { setOnline(false); });
    expect(mounts.length).toBe(4);
    expect(last().initialIndex).toBe(0);
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 0));
    vi.restoreAllMocks();
  });

  it('a restore after the shift change still keeps the index the driver left it', async () => {
    const emit = captureAppState();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(7_000_000);
    await renderScreen(Host);
    const points = last().points;
    await act(async () => { setOnline(true); });
    await act(async () => { last().onChange?.(1); });
    await emit('background');
    now.mockReturnValue(7_010_000);
    await emit('active');
    expect(last().initialIndex).toBe(1);
    expect(heights[heights.length - 1]).toBe(homeSheetHeightAt(points, 1));
    vi.restoreAllMocks();
  });
});
