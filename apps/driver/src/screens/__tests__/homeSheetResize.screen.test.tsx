// ============================================================
// Driver home sheet: pulled up, and the window changes its size (TG-110 round 3, B1).
//
// gorhom keeps the driver's place as an index. On a window that got smaller (two apps on the
// screen) the sheet's two heights became one: the place, 1, had no height, gorhom did not move
// the sheet, and the camera and "Conectarme" went by a height the sheet was not at.
//
// This runs gorhom's own code: the one that turns the snap points into positions
// (useAnimatedDetents) and the one that picks where the sheet goes when they change
// (getEvaluatedPosition, taken out of BottomSheet.tsx because the component needs a device).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, useEffect, useState } from 'react';
import { Animated, AppState, View } from 'react-native';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import ts from 'typescript';
import { renderScreen } from '@tricigo/screen-test/dom';

vi.mock('react-native-reanimated', () => ({
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  Easing: { out: () => () => 0, exp: () => 0 },
}));

/** The sheet as gorhom has it: the driver's place, and its top edge in the room under the header. */
const place = { index: -1, position: 0 };
interface Passed { snapPoints: number[]; index: number; topInset: number; enableDynamicSizing?: boolean; onChange: (index: number) => void }
let passed: Passed;
let mounted = 0;
vi.mock('@gorhom/bottom-sheet', async (importOriginal) => {
  function Sheet(props: Passed & { children?: React.ReactNode }) {
    passed = props;
    useEffect(() => {
      mounted += 1;
      place.index = props.index;
      settle();
      props.onChange(props.index);
      // The opening happens once, on mount.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return <View testID="bottom-sheet">{props.children}</View>;
  }
  return { ...(await importOriginal<object>()), default: Sheet };
});

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_SHEET_HANDLE_H, homeFooterHeight, homeMapInsets } from '@/utils/homeSheet';

const GORHOM = join(dirname(createRequire(import.meta.url).resolve('@gorhom/bottom-sheet/package.json')), 'src');
type Detents = { detents?: number[]; highestDetentPosition?: number; closedDetentPosition?: number };
const { useAnimatedDetents: runDetents } = (await import(/* @vite-ignore */ join(GORHOM, 'hooks/useAnimatedDetents.ts'))) as {
  useAnimatedDetents: (...args: unknown[]) => { get: () => Detents };
};

const BOTTOM_SHEET = readFileSync(join(GORHOM, 'components/bottomSheet/BottomSheet.tsx'), 'utf8');
function gorhomTarget(detents: Detents, index: number): number | undefined {
  const from = BOTTOM_SHEET.indexOf('function getEvaluatedPosition(');
  const body = BOTTOM_SHEET.slice(from, BOTTOM_SHEET.indexOf('\n      },\n      [', from) + '\n      }'.length);
  // Settled, with no keyboard and no finger on it.
  const scope: Record<string, unknown> = {
    animatedCurrentIndex: { value: index },
    animatedDetentsState: { get: () => detents },
    animatedKeyboardState: { get: () => ({ status: 'HIDDEN', heightWithinContainer: 0 }) },
    animatedAnimationState: { get: () => ({ status: 'STOPPED' }) },
    animatedContentGestureState: { value: 0 }, animatedHandleGestureState: { value: 0 },
    isInTemporaryPosition: { value: false }, isAnimatedOnMount: { value: true }, animatedPosition: { value: place.position },
    keyboardBehavior: 'interactive', keyboardBlurBehavior: 'none', android_keyboardInputMode: 'adjustPan', _providedIndex: 0,
    ANIMATION_SOURCE: { KEYBOARD: 'k', SNAP_POINT_CHANGE: 's' }, ANIMATION_STATUS: { RUNNING: 'RUNNING' },
    KEYBOARD_BLUR_BEHAVIOR: { restore: 'restore' }, KEYBOARD_STATUS: { SHOWN: 'SHOWN', HIDDEN: 'HIDDEN' },
    KEYBOARD_BEHAVIOR: { extend: 'extend', fillParent: 'fillParent', interactive: 'interactive' },
    State: { ACTIVE: 4 }, Platform: { OS: 'android' },
  };
  const js = ts.transpile(`(${body})`, { target: ts.ScriptTarget.ES2022 });
  return (new Function(...Object.keys(scope), `return ${js}`)(...Object.values(scope)) as (source: string) => number | undefined)('s');
}

const TOP_INSET = 84;
const TAB_BAR = 64;
/** A phone of 800 pt, and the half of it with another app above. */
const WHOLE = 736;
const HALF = 296;
let containerH = WHOLE;

const detentsNow = () => runDetents(
  passed.snapPoints,
  { get: () => ({ containerHeight: containerH - passed.topInset, handleHeight: HOME_SHEET_HANDLE_H, contentHeight: 600 }) },
  passed.enableDynamicSizing ?? true, undefined, false, false, 0,
).get();
/** evaluatePosition: it leaves without moving the sheet when there is no position to go to. */
function settle() {
  const target = gorhomTarget(detentsNow(), place.index);
  if (target !== undefined) place.position = target;
}
/** What the driver sees of the sheet, from its top edge to the tab bar. */
const visible = () => containerH - TOP_INSET - place.position;

const noop = vi.fn();
const base: HomeBottomSheetProps = {
  isOnline: false, isOnBreak: false, isIneligible: false, toggling: false, togglingBreak: false,
  needsSelfieCheck: false, isSelfieProcessing: false, selfieLoading: false, notificationsBlocked: false,
  todayEarnings: { amount: 4420, trips: 2 }, yesterdayEarnings: null, userName: 'Triciclo',
  navCountdown: null, nearestHotZone: null, nearestHotspot: null,
  fatigueLevel: 'none', sessionHours: 0,
  credit: 5000, lastRideEarning: null, topInset: TOP_INSET, containerHeight: WHOLE,
  onToggleOnline: noop, onToggleBreak: noop, onSubmitSelfie: noop, onCancelAutoNav: noop, onGoToSuggestion: noop,
  onOpenNotificationSettings: noop, onJoinWhatsapp: noop, onDismissWhatsapp: noop, onDismissSystemDrop: noop,
  onResendEmailLink: noop, onDismissEmailNotice: noop,
  ctaScaleAnim: new Animated.Value(1), onCtaPressIn: noop, onCtaPressOut: noop,
};
let told = 0;
const onSheetHeight = (h: number) => { told = h; };
let setHeight: (height: number) => void = noop;
function Home({ isOnline }: { isOnline: boolean }) {
  const [containerHeight, set] = useState(containerH);
  setHeight = set;
  return <HomeBottomSheet {...base} isOnline={isOnline} containerHeight={containerHeight} onSheetHeight={onSheetHeight} />;
}
async function open(isOnline: boolean, height = WHOLE) {
  containerH = height;
  await renderScreen(Home, { isOnline });
}
async function resize(height: number) {
  containerH = height;
  await act(async () => { setHeight(height); });
  settle();
}
/** The driver pulls the sheet up as far as it goes. */
async function pullUp() {
  place.index = passed.snapPoints.length - 1;
  settle();
  await act(async () => { passed.onChange(place.index); });
}
/** The sheet is at a height of its own, the one the camera was told, with the whole action on screen. */
function expectInPlace(isOnline: boolean) {
  expect(passed.snapPoints[place.index], `place ${place.index} of ${JSON.stringify(passed.snapPoints)}`).toBeDefined();
  expect(visible()).toBe(passed.snapPoints[place.index]);
  expect(told).toBe(visible());
  expect(homeMapInsets({ windowH: containerH + TAB_BAR, containerH, topInset: TOP_INSET, sheetH: told }).paddingBottom).toBe(visible() + TAB_BAR);
  // "Conectarme", or "Pausar" and "Desconectar", pinned to the bottom of what is seen, and the sheet under the header.
  expect(visible()).toBeGreaterThanOrEqual(HOME_SHEET_HANDLE_H + homeFooterHeight({ isOnline, isOnBreak: false, reachable: true, compact: true }));
  expect(place.position).toBeGreaterThanOrEqual(0);
}

beforeEach(() => { place.index = -1; place.position = 0; told = 0; mounted = 0; });
afterEach(() => { vi.restoreAllMocks(); });

describe.each([['offline', false], ['online', true]] as const)('B1: the sheet pulled up, %s', (_, isOnline) => {
  it('the window gets smaller: the sheet goes to a height it has', async () => {
    await open(isOnline);
    await pullUp();
    const before = visible();
    await resize(HALF);
    expectInPlace(isOnline);
    expect(visible()).toBeLessThan(before);
    expect(mounted).toBe(1);
  });

  it('smaller and back: it is again where the driver left it', async () => {
    await open(isOnline);
    await pullUp();
    const before = visible();
    for (const height of [HALF, 420, 340, HALF, WHOLE]) {
      await resize(height);
      expectInPlace(isOnline);
    }
    expect(visible()).toBe(before);
  });

  it('pulled up in the small window, which then grows', async () => {
    await open(isOnline, HALF);
    expectInPlace(isOnline);
    await pullUp();
    expectInPlace(isOnline);
    await resize(WHOLE);
    expectInPlace(isOnline);
    expect(place.index).toBe(1);
  });

  it('back from the background in the small window, it keeps its place for when the window grows', async () => {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((__: string, fn: (state: string) => void) => {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    }) as never);
    const emit = (state: string) => act(async () => { for (const fn of [...listeners]) fn(state); });
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await open(isOnline);
    await pullUp();
    const before = visible();
    await emit('background');
    await resize(HALF);
    now.mockReturnValue(1_060_000);
    await emit('active');
    expect(mounted).toBe(2);
    expectInPlace(isOnline);
    await resize(WHOLE);
    expectInPlace(isOnline);
    expect(visible()).toBe(before);
  });
});

it('gorhom does not move a sheet whose place has no height: the reason for two heights always', () => {
  expect(gorhomTarget({ detents: [212 - 170], highestDetentPosition: 42, closedDetentPosition: 212 }, 1)).toBeUndefined();
  expect(gorhomTarget({ detents: [43, 42], highestDetentPosition: 42, closedDetentPosition: 212 }, 1)).toBe(42);
  // And evaluatePosition leaves there.
  expect(BOTTOM_SHEET).toMatch(/const proposedPosition = getEvaluatedPosition\(source\);\s+if \(proposedPosition === undefined\) \{\s+return;/);
});
