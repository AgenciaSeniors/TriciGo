// ============================================================
// Steps and successes (TG-457): a new panel comes in from nothing instead of
// blinking, and a success never keeps anybody waiting.
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';
import { configureMotion, resetMotionForTests, startMotion, StepEnter, SUCCESS_OVERLAY_MS, SuccessOverlay } from '@tricigo/ui/motion';

const GB = 1024 ** 3;

async function boot(reduceMotion = false) {
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(reduceMotion);
  configureMotion({ device: { os: 'android', totalMemory: 6 * GB, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
  await act(async () => { startMotion(); });
}

/** The opacity drawn for the panel that holds `text`. */
function opacityOf(text: string): number {
  const leaf = Array.from(document.body.querySelectorAll<HTMLElement>('*')).filter((el) => el.textContent === text).at(-1)!;
  let opacity = 1;
  for (let el: HTMLElement | null = leaf; el; el = el.parentElement) {
    if (el.style.opacity !== '') opacity *= Number(el.style.opacity);
  }
  return opacity;
}

beforeEach(() => {
  resetMotionForTests();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('StepEnter', () => {
  let go: (step: string) => void;
  function Steps({ first = 'Buscando' }: { first?: string }) {
    const [step, setStep] = React.useState(first);
    go = setStep;
    return <StepEnter key={step}><Text>{step}</Text></StepEnter>;
  }

  it('the new panel is never drawn whole before it comes in', async () => {
    await boot();
    playTimings();
    await renderScreen(Steps);
    await advance(600);
    expect(opacityOf('Buscando')).toBe(1);

    const seen: number[] = [];
    await act(async () => { go('En camino'); });
    seen.push(opacityOf('En camino'));
    for (let i = 0; i < 20; i++) {
      await advance(16);
      seen.push(opacityOf('En camino'));
    }
    expect(screenText()).not.toContain('Buscando');
    expect(seen[0]).toBeLessThan(0.2);
    expect(seen.at(-1)).toBe(1);
    // Only up: a blink would go down again.
    for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!);
  });

  // Seen on an iPhone 17 (2026-12-25): after a trip the home stayed blank. On a slow phone the guard
  // below cut a native animation that had not ended, and React Native drew the panel later with the
  // value it had before the cut: 0. Only the JS side can put the end and have it stay.
  it('comes in without the native driver, so the guard has the last word', async () => {
    await boot();
    const timing = playTimings();
    await renderScreen(Steps);
    expect(timing.mock.calls.map(([, config]) => config.useNativeDriver)).toEqual([false]);
  });

  it('with reduce motion the panel is there at once', async () => {
    await boot(true);
    await renderScreen(Steps);
    await act(async () => { go('En camino'); });
    expect(opacityOf('En camino')).toBe(1);
  });

  it('a lost animation does not leave the panel invisible', async () => {
    await boot();
    vi.spyOn(Animated, 'timing').mockReturnValue({ start: () => {}, stop: () => {}, reset: () => {} } as never);
    await renderScreen(Steps);
    expect(opacityOf('Buscando')).toBe(0);
    await advance(700);
    expect(opacityOf('Buscando')).toBe(1);
  });
});

describe('SuccessOverlay', () => {
  it('gives way by itself after 700 ms, once', async () => {
    await boot();
    const onDone = vi.fn();
    await renderScreen(() => <SuccessOverlay title="¡Regalo enviado!" onDone={onDone} />);
    expect(screenText()).toContain('¡Regalo enviado!');
    await advance(SUCCESS_OVERLAY_MS - 20);
    expect(onDone).not.toHaveBeenCalled();
    await advance(1000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('a touch skips it, and the timer does not close twice', async () => {
    await boot();
    const onDone = vi.fn();
    await renderScreen(() => <SuccessOverlay title="¡Regalo enviado!" onDone={onDone} />);
    await advance(100);
    await press(getButton('¡Regalo enviado!'));
    expect(onDone).toHaveBeenCalledTimes(1);
    await advance(2000);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('leaving with the back gesture does not navigate back again', async () => {
    await boot();
    const onDone = vi.fn();
    const screen = await renderScreen(() => <SuccessOverlay title="¡Regalo enviado!" onDone={onDone} />);
    await screen.unmount();
    await advance(2000);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('with reduce motion nothing covers the screen and nobody waits', async () => {
    await boot(true);
    const onDone = vi.fn();
    await renderScreen(() => <SuccessOverlay title="¡Regalo enviado!" onDone={onDone} />);
    expect(screenText()).not.toContain('¡Regalo enviado!');
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
