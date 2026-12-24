// ============================================================
// Animations that take their time in a test (TG-457).
//
// react-native-web swaps Animated for a mock when NODE_ENV is "test": every
// animation jumps to its end as soon as it starts, so a test cannot see what is
// drawn on the way. playTimings() puts back an Animated.timing that moves with
// the clock. Use it with vi.useFakeTimers() and advance().
// ============================================================

import { Animated } from 'react-native';
// @ts-expect-error It has no types: the Animated the browser uses, which is React Native's own code.
import AnimatedImplementation from 'react-native-web/dist/vendor/react-native/Animated/AnimatedImplementation';
import { vi } from 'vitest';

const FRAME_MS = 16;

interface ReadableValue extends Animated.Value {
  __getValue(): number;
}

/** Undone by vi.restoreAllMocks(). Returns the spy, to read the configs it was called with. */
export function playTimings() {
  return vi.spyOn(Animated, 'timing').mockImplementation((value, config) => {
    const animated = value as ReadableValue;
    const duration = config.duration ?? 500;
    const easing = config.easing ?? ((t: number) => t);
    let frame: ReturnType<typeof setInterval> | undefined;
    return {
      start(callback?: (result: { finished: boolean }) => void) {
        const from = animated.__getValue();
        const to = config.toValue as number;
        const startedAt = Date.now();
        frame = setInterval(() => {
          const t = duration <= 0 ? 1 : Math.min(1, (Date.now() - startedAt) / duration);
          animated.setValue(t === 1 ? to : from + (to - from) * easing(t));
          if (t === 1) {
            clearInterval(frame);
            callback?.({ finished: true });
          }
        }, FRAME_MS);
      },
      stop() { clearInterval(frame); },
      reset() { clearInterval(frame); },
    } as Animated.CompositeAnimation;
  });
}

/**
 * All of Animated moving with the clock, loops and sequences included: the
 * code that runs in the app instead of the mock. For what starts, stops or
 * combines animations. Undone by vi.restoreAllMocks().
 */
export function playAnimations(): void {
  const real = AnimatedImplementation as typeof Animated;
  for (const name of ['timing', 'spring', 'delay', 'sequence', 'parallel', 'stagger', 'loop'] as const) {
    vi.spyOn(Animated, name).mockImplementation(real[name] as never);
  }
}
