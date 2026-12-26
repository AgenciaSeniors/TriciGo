import { act, createElement, useEffect, useReducer, useRef, type ComponentType } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { midnightEmber } from '@tricigo/theme';
import { Screen } from '@tricigo/ui/Screen';
import { OfflineBanner } from '@/components/OfflineBanner';
import { MapStatusBar } from '@/components/map/MapStatusBar';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';

const state = vi.hoisted(() => ({ online: false, processing: false, index: 1 }));
const bar = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
// React Native keeps the mounted StatusBars in a stack, in the order they were mounted, and the last
// one that names a barStyle wins. react-native-web draws none of them.
const statusBars = vi.hoisted(() => ({ stack: [] as { barStyle?: string }[] }));
const clockInk = () => statusBars.stack.reduce<string | undefined>((ink, entry) => entry.barStyle ?? ink, undefined);
// Whether the screen of the map is in front: its effect runs again when that changes.
const focus = vi.hoisted(() => ({ on: true }));
vi.mock('expo-router', async (orig) => ({
  ...(await orig<typeof import('expo-router')>()),
  useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => (focus.on ? effect() : undefined), [focus.on, effect]),
}));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => state.online }));
// react-native-web drops `accessible`, so the progress bar's native props are recorded.
vi.mock('react-native', async (orig) => {
  const RN = await orig<Record<string, unknown>>();
  const View = RN.View as ComponentType<Record<string, unknown>>;
  const Recorded = (props: Record<string, unknown>) => {
    if (props.accessibilityRole === 'progressbar') bar.props = props;
    return createElement(View, props);
  };
  const StatusBar = ({ barStyle }: { barStyle?: string }) => {
    const entry = useRef<{ barStyle?: string }>({});
    entry.current.barStyle = barStyle;
    useEffect(() => {
      const mine = entry.current;
      statusBars.stack.push(mine);
      return () => { statusBars.stack.splice(statusBars.stack.indexOf(mine), 1); };
    }, []);
    return null;
  };
  return (await import('./support/nativewindColors')).classNameRecorder({ ...RN, View: Recorded, StatusBar });
});
vi.mock('@tricigo/api', async (orig) => ({
  ...(await orig<typeof import('@tricigo/api')>()),
  onQueueChange: (notify: (queue: unknown[], status: unknown) => void) => {
    if (state.processing) {
      notify(
        [{ id: 'a', action: 'ride.complete', timestamp: Date.now() - 300_000, retries: 1 }],
        { isProcessing: true, currentAction: 'ride.complete', currentIndex: state.index, total: 2 },
      );
    }
    return () => {};
  },
}));

afterEach(() => {
  focus.on = true;
  state.online = false;
  state.processing = false;
  state.index = 1;
  bar.props = null;
  vi.useRealTimers();
});

it('keeps the offline and reconnecting notice below the phone clock until recovery', async () => {
  setSafeAreaInsets({ top: 36 });
  vi.useFakeTimers();
  let refresh!: () => void;
  const { container } = await renderScreen(function App() {
    [, refresh] = useReducer((i: number) => i + 1, 0);
    return <OfflineBanner />;
  });
  const wrapper = container.firstElementChild!;
  const strip = wrapper.firstElementChild!;
  expect.soft(getComputedStyle(strip).height).toBe('36px');
  // The strip and the notice are one band, and the light clock reads on it. Android's dark icons
  // are black at 60%: 2.91:1 on the grey this strip had (emulator, 23/12/2026).
  const clockBg = backgroundBehind(strip, await compileNativewind(allClasses(container)), 'light', parseColor('#FFFFFF')!);
  expect.soft(hex(clockBg)).toBe(hex(parseColor(midnightEmber.map.bg.surface)!));
  expect.soft(contrast(parseColor('#FFFFFF')!, clockBg)).toBeGreaterThanOrEqual(4.5);
  const notice = wrapper.lastElementChild!;
  expect.soft(parseColor(getComputedStyle(notice).backgroundColor)).toEqual(parseColor(midnightEmber.map.bg.surface));
  expect(screenText()).toContain('Sin conexión');
  state.online = true;
  await act(async () => refresh());
  expect(screenText()).toContain('Reconectando');
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(container.childElementCount).toBe(0);
});

it.each(['light', 'dark'] as const)('keeps sync text and progress legible in %s mode', async (scheme) => {
  state.online = true;
  state.processing = true;
  const { container } = await renderScreen(OfflineBanner);
  await press(container.querySelector('[role="button"], [tabindex]')!);
  const nw = await compileNativewind(allClasses(container));
  const base = parseColor(scheme === 'dark' ? '#000000' : '#FFFFFF')!;
  for (const text of [/Sincronizando 1\/2/, 'Finalizar viaje', 'hace 5 min', '1/3']) {
    const el = getByText(text);
    const bg = backgroundBehind(el, nw, scheme, base);
    const fg = over(textColor(el, nw, scheme)!.color, bg);
    expect.soft(contrast(fg, bg), text.toString() + ' ' + hex(fg) + ' on ' + hex(bg)).toBeGreaterThanOrEqual(4.5);
  }
  const progress = container.querySelector('[role="progressbar"]')!;
  expect(progress).not.toBeNull();
  expect(progress.getAttribute('aria-valuenow')).toBe('50');
  const filled = progress.firstElementChild!;
  expect(getComputedStyle(filled).width).toBe('50%');
  const fill = backgroundBehind(filled, nw, scheme, base);
  const track = backgroundBehind(progress, nw, scheme, base);
  expect(hex(fill)).toBe(midnightEmber.accent[500]);
  expect(contrast(fill, track)).toBeGreaterThanOrEqual(3);
});

// A native view with a role is still skipped by TalkBack unless it is `accessible`,
// and the fill has no size to focus before the first action is sent.
it('lets a screen reader reach the sync progress from the first action', async () => {
  state.online = true;
  state.processing = true;
  state.index = 0;
  const { container } = await renderScreen(OfflineBanner);
  const progress = container.querySelector<HTMLElement>('[role="progressbar"]')!;
  expect(progress.getAttribute('aria-valuenow')).toBe('0');
  expect.soft(progress.style.width).not.toBe('0%');
  expect(bar.props?.accessible).toBe(true);
});

// Every page names its own clock icons, dark on the light pages, also one opened under the notice.
it('keeps the clock icons light while the notice is up, on the open page and on the next one', async () => {
  vi.useFakeTimers();
  state.online = true;
  let refresh!: () => void;
  let next = false;
  await renderScreen(function App() {
    [, refresh] = useReducer((i: number) => i + 1, 0);
    return (
      <>
        <OfflineBanner />
        <Screen bg="white">{null}</Screen>
        {next && <Screen bg="white">{null}</Screen>}
      </>
    );
  });
  expect(clockInk()).toBe('dark-content');
  state.online = false;
  await act(async () => refresh());
  expect.soft(clockInk(), 'open page').toBe('light-content');
  next = true;
  await act(async () => refresh());
  expect.soft(clockInk(), 'page opened under the notice').toBe('light-content');
  state.online = true;
  await act(async () => refresh());
  expect.soft(clockInk(), 'reconnecting').toBe('light-content');
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(clockInk(), 'notice gone').toBe('dark-content');
});

// The home and the active ride name their icons through the map, and mount under the notice.
it.each(['light', 'dark'] as const)('keeps the clock icons light over the %s map, also when the driver comes back to it', async (map) => {
  vi.useFakeTimers();
  let refresh!: () => void;
  await renderScreen(function App() {
    [, refresh] = useReducer((i: number) => i + 1, 0);
    return <><OfflineBanner /><MapStatusBar theme={map} /></>;
  });
  expect.soft(clockInk(), 'the map opens').toBe('light-content');
  for (const inFront of [false, true]) {
    focus.on = inFront;
    await act(async () => refresh());
    expect.soft(clockInk(), inFront ? 'back on the map' : 'another tab').toBe('light-content');
  }
  state.online = true;
  await act(async () => refresh());
  expect.soft(clockInk(), 'reconnecting').toBe('light-content');
  await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
  expect(clockInk(), 'notice gone').toBe(map === 'dark' ? 'light-content' : 'dark-content');
});

it('keeps the clock icons light over a page that does not name them', async () => {
  await renderScreen(OfflineBanner);
  expect(clockInk()).toBe('light-content');
});
