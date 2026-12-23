import { act, createElement, useReducer, type ComponentType } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { midnightEmber } from '@tricigo/theme';
import { OfflineBanner } from '@/components/OfflineBanner';
import {
  allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor,
} from './support/nativewindColors';

const state = vi.hoisted(() => ({ online: false, processing: false, index: 1 }));
const bar = vi.hoisted(() => ({ props: null as Record<string, unknown> | null }));
vi.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => state.online }));
// react-native-web drops `accessible`, so the progress bar's native props are recorded.
vi.mock('react-native', async (orig) => {
  const RN = await orig<Record<string, unknown>>();
  const View = RN.View as ComponentType<Record<string, unknown>>;
  const Recorded = (props: Record<string, unknown>) => {
    if (props.accessibilityRole === 'progressbar') bar.props = props;
    return createElement(View, props);
  };
  return (await import('./support/nativewindColors')).classNameRecorder({ ...RN, View: Recorded });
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
  const inset = getComputedStyle(wrapper.firstElementChild!);
  expect.soft(inset.height).toBe('36px');
  const clockBg = over(
    { ...parseColor(inset.backgroundColor)!, a: Number(inset.opacity || 1) },
    parseColor(getComputedStyle(wrapper).backgroundColor)!,
  );
  for (const ink of ['#000000', '#FFFFFF']) {
    expect.soft(contrast(parseColor(ink)!, clockBg)).toBeGreaterThanOrEqual(4.5);
  }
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
