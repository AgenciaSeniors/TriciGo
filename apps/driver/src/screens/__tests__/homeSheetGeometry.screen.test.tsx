// ============================================================
// Driver home sheet geometry (TG-110 round 1: B3, B4, B5).
//
// B3: gorhom adds a snap point of its own from the content's height when dynamic sizing is on
//     (its default) and sorts it in, so the index the sheet reports no longer matches the declared
//     points the camera and the recenter button read. The home sheet turns it off; this runs
//     gorhom's real detent code (useAnimatedDetents) with the props the sheet passes.
// B4: tall content (large text, a long notice, the pinned action) could take the whole room
//     under the header and leave no map, with the recenter button under the header.
// B5: after a while in the background, reanimated 4.3.0 can leave the settled sheet off screen.
//     snapToIndex to the same index is a no-op in gorhom (animateToPosition returns when the target
//     equals animatedPosition); the sheet is mounted again at the index the driver left it.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Animated, AppState } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// gorhom's own detent code, run as its derived value would on the UI thread.
// The real reanimated only runs on a device; gorhom's detent module needs these two names.
vi.mock('react-native-reanimated', () => ({
  useDerivedValue: (fn: () => unknown) => ({ get: fn }),
  Easing: { out: () => () => 0, exp: () => 0 },
}));
// Loaded by path at run time: its source is not part of this app's type check.
const GORHOM_DETENTS = join(dirname(createRequire(import.meta.url).resolve('@gorhom/bottom-sheet/package.json')), 'src/hooks/useAnimatedDetents.ts');
type UseAnimatedDetents = (...args: unknown[]) => { get: () => { detents?: number[] } };
// Not a hook here: reanimated's useDerivedValue is mocked to a plain getter, so this runs gorhom's math.
const { useAnimatedDetents: runGorhomDetents } = (await import(/* @vite-ignore */ GORHOM_DETENTS)) as { useAnimatedDetents: UseAnimatedDetents };

import { HomeBottomSheet, type HomeBottomSheetProps } from '@/components/HomeBottomSheet';
import { HOME_SHEET_HANDLE_H, HOME_SHEET_MIN_MAP_H, homeMapInsets, homeSheetHeightAt, homeSheetSnapPoints } from '@/utils/homeSheet';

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
const sheet = () => document.querySelector('[data-testid="bottom-sheet"]') as HTMLElement;

/** The heights gorhom really snaps to, lowest first, for the props the sheet passed. */
function gorhomHeights(points: number[], dynamic: boolean, containerH: number, contentH: number): number[] {
  const state = runGorhomDetents(
    points,
    { get: () => ({ containerHeight: containerH, handleHeight: HOME_SHEET_HANDLE_H, contentHeight: contentH }) },
    dynamic, undefined, false, false, 0,
  );
  return (state.get().detents ?? []).map((position) => containerH - position).sort((a, b) => a - b);
}

describe('B3: the index the sheet reports is the height the camera reads', () => {
  it.each([
    ['content that adds a middle point', 332],
    ['content taller than the high point', 660],
  ])('%s', async (_, contentH) => {
    const containerH = 736 - 84; // gorhom measures the room below the top inset.
    await renderScreen(Sheet, base);
    const points = JSON.parse(sheet().dataset.snapPoints!) as number[];
    const dynamic = sheet().dataset.dynamicSizing === 'true';
    const real = gorhomHeights(points, dynamic, containerH, contentH);
    expect(real).toHaveLength(points.length);
    real.forEach((height, index) => expect(homeSheetHeightAt(points, index), `index ${index}`).toBe(height));
  });
});

describe('B4: tall content leaves room for the map and the recenter button', () => {
  const windowH = 640;
  const sizes = { containerH: 576, topInset: 84, peekH: 430, footerH: 92 };
  it('a small screen with a long notice and large text', () => {
    const points = homeSheetSnapPoints(sizes);
    for (let index = 0; index < points.length; index += 1) {
      const sheetH = homeSheetHeightAt(points, index);
      const map = sizes.containerH - sizes.topInset - sheetH;
      expect(map, `index ${index}`).toBeGreaterThanOrEqual(HOME_SHEET_MIN_MAP_H);
      const { recenterBottom } = homeMapInsets({ windowH, containerH: sizes.containerH, topInset: sizes.topInset, sheetH });
      const buttonTop = windowH - recenterBottom - 44;
      expect(buttonTop, `index ${index}`).toBeGreaterThanOrEqual(sizes.topInset);
    }
  });

  it('even larger text: the sheet stays capped, its content scrolls with the action pinned', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 900 });
    expect(Math.max(...points)).toBeLessThanOrEqual(sizes.containerH - sizes.topInset - HOME_SHEET_MIN_MAP_H);
  });

  it('the action alone always fits, even where the map must give way', () => {
    const tiny = { containerH: 400, topInset: 84, peekH: 300, footerH: 180 };
    const points = homeSheetSnapPoints(tiny);
    expect(points[0]).toBeGreaterThanOrEqual(HOME_SHEET_HANDLE_H + tiny.footerH);
  });

  it('the recenter button never goes under the header', () => {
    const { recenterBottom } = homeMapInsets({ windowH: 640, containerH: 576, topInset: 84, sheetH: 492 });
    expect(640 - recenterBottom - 44).toBeGreaterThanOrEqual(84);
  });
});

describe('B5: back from the background, the sheet is mounted again where the driver left it', () => {
  function captureAppState() {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (state: string) => void) => {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    }) as never);
    return (state: string) => act(async () => { for (const fn of [...listeners]) fn(state); });
  }

  it('after two seconds or more away, a new sheet at the same index', async () => {
    const emit = captureAppState();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1_000_000);
    await renderScreen(Sheet, { ...base, containerHeight: 900 });
    const first = sheet().dataset.instance;
    await emit('background');
    now.mockReturnValue(1_000_000 + 60_000);
    await emit('active');
    expect(sheet().dataset.instance).not.toBe(first);
    expect(sheet().dataset.index).toBe('0');
    vi.restoreAllMocks();
  });

  it('a quick switch (under two seconds) leaves it alone', async () => {
    const emit = captureAppState();
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(2_000_000);
    await renderScreen(Sheet, base);
    const first = sheet().dataset.instance;
    await emit('background');
    now.mockReturnValue(2_000_000 + 500);
    await emit('active');
    expect(sheet().dataset.instance).toBe(first);
    vi.restoreAllMocks();
  });
});

// ============================================================
// TG-110 m2 round 1, B6: the recenter button never sits on the round buttons of the right column
// (popular zones, simple map, suggest a place). Online with a location, at 480, 640 and 800 pt,
// with the sheet open and expanded: no two touch areas overlap.
// ============================================================
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_ROW_WIDTH, homeMapCovers, placeMapOrnaments } from '@tricigo/utils';
import { MAP_EDGE } from '@/components/MapRoundButton';
import { HOME_MAP_CONTROL_TOPS, homeMapControlsBottom } from '@/utils/homeSheet';

describe('m2 B6: the map controls never overlap', () => {
  const W = 360;
  const SIZE = 44;
  type Rect = { x: number; y: number; name: string };
  const hit = (a: Rect, b: Rect) => a.x < b.x + SIZE && b.x < a.x + SIZE && a.y < b.y + SIZE && b.y < a.y + SIZE;
  const statusBar = 24;
  const topInset = statusBar + 60;

  it.each([
    [480, { peekH: 150, footerH: 64 }],
    [480, { peekH: 150, footerH: 180 }],
    [640, { peekH: 150, footerH: 64 }],
    [640, { peekH: 430, footerH: 92 }],
    [800, { peekH: 150, footerH: 64 }],
    [800, { peekH: 430, footerH: 152 }],
  ] as const)('window %i pt, sheet %o', (windowH, measured) => {
    const containerH = windowH - 64;
    const points = homeSheetSnapPoints({ containerH, topInset, ...measured });
    const columnBottom = homeMapControlsBottom({ safeTop: statusBar, popular: true, simple: true, suggest: true, preview: false });
    const column: Rect[] = (['popular', 'simple', 'suggest'] as const).map((name) => ({
      name, x: W - MAP_EDGE - SIZE, y: statusBar + HOME_MAP_CONTROL_TOPS[name],
    }));
    for (let index = 0; index < points.length; index += 1) {
      const sheetH = homeSheetHeightAt(points, index);
      const { recenterBottom, recenterSide } = homeMapInsets({ windowH, containerH, topInset, sheetH, columnBottom });
      const recenter: Rect = { name: 'recenter', x: recenterSide === 'left' ? MAP_ORNAMENT_ROW_WIDTH : W - MAP_EDGE - SIZE, y: windowH - recenterBottom - SIZE };
      for (const button of column) expect(hit(recenter, button), `${button.name} at index ${index}`).toBe(false);
      // TG-8: on the left, the Mapbox logo and its "i" rest over the sheet too.
      const logoTop = windowH - placeMapOrnaments(homeMapCovers({ windowHeight: windowH, screenHeight: containerH, sheet: { px: sheetH }, top: topInset })) - MAP_ORNAMENT_HEIGHT;
      const besideLogo = recenter.x >= MAP_ORNAMENT_ROW_WIDTH || recenter.y >= logoTop + MAP_ORNAMENT_HEIGHT || recenter.y + SIZE <= logoTop;
      expect(besideLogo, `the logo at index ${index}`).toBe(true);
      // Still under the header and above the sheet's top edge or on it, as before.
      expect(recenter.y, `index ${index}`).toBeGreaterThanOrEqual(topInset);
    }
  });

  it('offline (no column) or with room under the column, it stays bottom-right above the sheet', () => {
    const r = homeMapInsets({ windowH: 800, containerH: 736, topInset: 84, sheetH: 250, columnBottom: 0 });
    expect(r.recenterSide).toBe('right');
    const below = homeMapInsets({ windowH: 800, containerH: 736, topInset: 84, sheetH: 250, columnBottom: 236 });
    expect(below.recenterSide).toBe('right');
    expect(below.recenterBottom).toBe(250 + 64 + 16);
  });
});
