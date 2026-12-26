// ============================================================
// The minutes of the ride, back to normal when the calculation ends (TG-8).
//
// The phone runs these animations on its own thread. When one is stopped it says a moment later
// where it was, and React Native writes that over whatever was set by hand meanwhile
// (`__startAnimationIfNative` in Animation.js): the badge stayed dim, or a little bigger. What
// comes after is another animation, that ends after that answer.
// ============================================================

import React, { act, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { playAnimations } from '@tricigo/screen-test/animated';
import { advance, renderScreen } from '@tricigo/screen-test/dom';
import { ETABadge } from '@tricigo/ui/ETABadge';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

type Value = Animated.Value & { __getValue(): number; _updateValue(value: number, flush: boolean): void };

/** Animations of the interface thread: the end of a stopped one arrives late, with the value it had. */
function playNative() {
  playAnimations();
  const timing = vi.mocked(Animated.timing).getMockImplementation()!;
  vi.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const moved = value as Value;
    const animation = timing(value, { ...config, useNativeDriver: false });
    let running = false;
    return {
      ...animation,
      start: (told) => { running = true; animation.start((end) => { running = false; told?.(end); }); },
      stop: () => {
        const was = moved.__getValue();
        if (running) setTimeout(() => moved._updateValue(was, true), 16);
        animation.stop();
      },
    } as Animated.CompositeAnimation;
  });
}

let set: (props: { isCalculating?: boolean; urgent?: boolean }) => void;
function Badge() {
  const [props, setProps] = useState<{ isCalculating?: boolean; urgent?: boolean }>({});
  set = setProps;
  return <ETABadge label="Llega en 4 min" {...props} />;
}
const badge = () => document.querySelector<HTMLElement>('[aria-label="Llega en 4 min"]')!.style;
const look = () => ({ opacity: Number(badge().opacity), scale: Number(/scale\(([\d.]+)\)/.exec(badge().transform)?.[1]) });

beforeEach(async () => {
  resetMotionForTests();
  vi.useFakeTimers();
  playNative();
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
  await act(async () => { startMotion(); });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetMotionForTests();
});

it.each([['isCalculating', 'opacity'], ['urgent', 'scale']] as const)('goes back when it stops being "%s"', async (state, what) => {
  await renderScreen(Badge);
  await act(async () => { set({ [state]: true }); });
  await advance(500);
  expect(look()[what]).not.toBeCloseTo(1, 2);
  await act(async () => { set({}); });
  await advance(1000);
  expect(look()).toEqual({ opacity: 1, scale: 1 });
});
