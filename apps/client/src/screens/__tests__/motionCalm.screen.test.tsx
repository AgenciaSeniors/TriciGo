// ============================================================
// "Reduce motion" turned on while things move (TG-457): what decorates stops
// there and then, in its place, and whoever waited for its end is told.
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Animated, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playAnimations } from '@tricigo/screen-test/animated';
import { advance, getButton, renderScreen } from '@tricigo/screen-test/dom';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { Button } from '@tricigo/ui/Button';
import { Skeleton } from '@tricigo/ui/Skeleton';
import { Text } from '@tricigo/ui/Text';
import { configureMotion, getMotionLevel, Motion, PopIn, resetMotionForTests, startMotion, StepEnter } from '@tricigo/ui/motion';
import { DriverInfoMiniCard } from '@/components/DriverInfoMiniCard';

const GB = 1024 ** 3;
let turnReduceMotion: (on: boolean) => void;
const calm = () => act(async () => { turnReduceMotion(true); });
const read = (value: Animated.Value) => (value as Animated.Value & { __getValue(): number }).__getValue();
const native = { useNativeDriver: true } as const;

beforeEach(async () => {
  resetMotionForTests();
  vi.useFakeTimers();
  playAnimations();
  vi.spyOn(console, 'warn').mockImplementation(() => {}); // "useNativeDriver is not supported" in a browser
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_name: string, handler: (on: boolean) => void) => {
    turnReduceMotion = handler;
    return { remove: () => {} };
  }) as never);
  configureMotion({ device: { os: 'android', totalMemory: 6 * GB, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
  await act(async () => { startMotion(); });
  expect(getMotionLevel()).toBe('full');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// Review of #2070 (R1): four screens of the driver came in one section after the other on every phone.
describe('a cascade', () => {
  const cascade = (done = vi.fn()) => {
    const values = [0, 0, 0].map(() => new Animated.Value(0));
    Motion.stagger(80, values.map((value) => Motion.timing(value, { toValue: 1, duration: 380, ...native }))).start(done);
    return { values, done };
  };

  it('comes in one after the other on a phone that takes it', async () => {
    const { values, done } = cascade();
    await advance(60);
    expect(values.map((value) => read(value) > 0)).toEqual([true, false, false]);
    await advance(80);
    expect(values.map((value) => read(value) > 0)).toEqual([true, true, false]);
    await advance(600);
    expect(values.map(read)).toEqual([1, 1, 1]);
    expect(done.mock.calls).toEqual([[{ finished: true }]]);
  });

  it('comes in all at once at the simple level, and still tells who waits', async () => {
    resetMotionForTests();
    configureMotion({ device: { os: 'android', totalMemory: 2.5 * GB, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
    await act(async () => { startMotion(); });
    expect(getMotionLevel()).toBe('simple');
    const { values, done } = cascade();
    await advance(60);
    expect(values.map((value) => read(value) > 0)).toEqual([true, true, true]);
    expect(new Set(values.map(read)).size).toBe(1);
    await advance(400);
    expect(values.map(read)).toEqual([1, 1, 1]);
    expect(done.mock.calls).toEqual([[{ finished: true }]]);
  });

  it('that has not started yet takes the level of the moment it starts', async () => {
    const values = [0, 0].map(() => new Animated.Value(0));
    const waiting = Motion.stagger(80, values.map((value) => Motion.timing(value, { toValue: 1, duration: 380, ...native })));
    resetMotionForTests();
    configureMotion({ device: { os: 'android', totalMemory: 2.5 * GB, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
    await act(async () => { startMotion(); });
    waiting.start();
    await advance(60);
    expect(values.map((value) => read(value) > 0)).toEqual([true, true]);
  });
});

describe('Motion, stopped on its way', () => {
  it('goes to its end, tells once who waits, and no later frame moves it', async () => {
    const value = new Animated.Value(0);
    const done = vi.fn();
    Motion.timing(value, { toValue: 8, duration: 2000, ...native }).start(done);
    await advance(400);
    expect(read(value)).toBeGreaterThan(0);
    expect(read(value)).toBeLessThan(8);
    await calm();
    expect(read(value)).toBe(8);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ finished: true });
    const moved = vi.fn();
    value.addListener(moved);
    await advance(3000);
    expect(moved).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledTimes(1);
  });

  it('a whole choreography ends together: what waited its turn does not wait any more', async () => {
    const [a, b, c, d] = [0, 0, 0, 0].map(() => new Animated.Value(0)) as [Animated.Value, Animated.Value, Animated.Value, Animated.Value];
    const done = vi.fn();
    Animated.parallel([
      Motion.timing(a, { toValue: 1, duration: 300, delay: 900, ...native }),
      Animated.sequence([
        Motion.timing(b, { toValue: 5, duration: 600, ...native }),
        Motion.delay(700),
        Motion.spring(b, { toValue: 2, ...native }),
      ]),
      Motion.stagger(400, [
        Motion.timing(c, { toValue: 3, duration: 100, ...native }),
        Motion.timing(d, { toValue: 4, duration: 100, ...native }),
      ]),
    ]).start(done);
    await advance(200);
    expect([a, d].map(read)).toEqual([0, 0]);
    await calm();
    expect([a, b, c, d].map(read)).toEqual([1, 2, 3, 4]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ finished: true });
  });

  // A native animation that is cut answers later with the value it had, and React Native draws with
  // it (0.83, Animation.js, startAnimatingNode): what was calmed went back to the middle of its way.
  describe('with a native side that answers late', () => {
    const answersLate = (value: Animated.Value) => {
      const stop = value.stopAnimation.bind(value);
      let running = true;
      vi.spyOn(value, 'stopAnimation').mockImplementation((callback) => {
        const [was, cut] = [read(value), running];
        running = false;
        stop();
        setTimeout(() => {
          // As React Native does: the value changes and nothing that moves is stopped.
          if (cut) (value as unknown as { _updateValue(to: number, flush: boolean): void })._updateValue(was, false);
          callback?.(read(value));
        }, 30);
      });
      return value;
    };

    it('stays at its end', async () => {
      const value = answersLate(new Animated.Value(0));
      Motion.timing(value, { toValue: 8, duration: 2000, ...native }).start();
      await advance(400);
      await calm();
      expect(read(value)).toBe(8);
      await advance(100);
      expect(read(value)).toBe(8);
    });

    it('does not take back what moved it next', async () => {
      const value = answersLate(new Animated.Value(0));
      Motion.timing(value, { toValue: 8, duration: 2000, ...native }).start();
      await advance(400);
      await calm();
      Motion.timing(value, { toValue: 2, duration: 2000, ...native }).start();
      await advance(100);
      expect(read(value)).toBe(2);
    });

    it('does not cut the next animation, when things move again', async () => {
      const value = answersLate(new Animated.Value(0));
      Motion.timing(value, { toValue: 8, duration: 2000, ...native }).start();
      await advance(400);
      await calm();
      await act(async () => { turnReduceMotion(false); });
      const done = vi.fn();
      Motion.timing(value, { toValue: 0, duration: 1000, ...native }).start(done);
      await advance(1200);
      expect(read(value)).toBe(0);
      expect(done).toHaveBeenCalledWith({ finished: true });
    });
  });

  it('one that was stopped, or gave way to another, is not brought back', async () => {
    const [stopped, replaced] = [new Animated.Value(0), new Animated.Value(0)];
    const first = vi.fn();
    const one = Motion.timing(stopped, { toValue: 9, duration: 1000, ...native });
    one.start();
    Motion.timing(replaced, { toValue: 9, duration: 1000, ...native }).start(first);
    await advance(100);
    one.stop();
    const where = read(stopped);
    Motion.timing(replaced, { toValue: -3, duration: 1000, ...native }).start();
    expect(first).toHaveBeenCalledWith({ finished: false });
    await advance(100);
    await calm();
    expect(read(stopped)).toBe(where);
    expect(read(replaced)).toBe(-3);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('started twice, the first start hears that it was cut short', async () => {
    const value = new Animated.Value(0);
    const [first, second] = [vi.fn(), vi.fn()];
    const animation = Motion.timing(value, { toValue: 5, duration: 1000, ...native });
    animation.start(first);
    await advance(100);
    animation.start(second);
    expect(first).toHaveBeenCalledWith({ finished: false });
    await calm();
    expect(read(value)).toBe(5);
    expect(second).toHaveBeenCalledWith({ finished: true });
    expect([first, second].map((told) => told.mock.calls.length)).toEqual([1, 1]);
  });

  it('made before and started after, it does not move either', async () => {
    const value = new Animated.Value(0);
    const [timing, loop] = [Motion.timing(value, { toValue: 1, duration: 500, ...native }), Motion.loop(Motion.timing(new Animated.Value(0), { toValue: 1, duration: 500, ...native }))];
    await calm();
    loop.start();
    timing.start();
    expect(read(value)).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a loop stops where it started from: it has no end to go to', async () => {
    const [scale, alone] = [new Animated.Value(1), new Animated.Value(0.6)];
    const done = vi.fn();
    Motion.loop(Animated.sequence([
      Motion.timing(scale, { toValue: 1.4, duration: 500, ...native }),
      Motion.timing(scale, { toValue: 1, duration: 500, ...native }),
    ])).start(done);
    Motion.loop(Motion.timing(alone, { toValue: 1, duration: 500, useNativeDriver: false })).start();
    // Well into its second round.
    await advance(1300);
    expect(read(scale)).toBeGreaterThan(1.05);
    await calm();
    expect([scale, alone].map(read)).toEqual([1, 0.6]);
    await advance(3000);
    expect([scale, alone].map(read)).toEqual([1, 0.6]);
    expect(done).not.toHaveBeenCalledWith({ finished: true });
  });

  it('turned off again, what comes next moves', async () => {
    await calm();
    await act(async () => { turnReduceMotion(false); });
    const value = new Animated.Value(0);
    Motion.timing(value, { toValue: 1, duration: 1000, ...native }).start();
    await advance(300);
    expect(read(value)).toBeLessThan(1);
    expect(read(value)).toBeGreaterThan(0);
  });
});

describe('the pieces of the base', () => {
  /** Every style that Animated writes, in order. */
  const look = () => Array.from(document.querySelectorAll<HTMLElement>('[style*="opacity"], [style*="transform"]'))
    .map((node) => `${node.style.opacity}|${node.style.transform}`);

  it.each([
    ['StepEnter', () => <StepEnter><Text>Panel</Text></StepEnter>],
    ['PopIn', () => <PopIn><Text>Listo</Text></PopIn>],
    ['AnimatedCard', () => <AnimatedCard><Text>Tarjeta</Text></AnimatedCard>],
    ['Skeleton', () => <Skeleton width={80} height={12} />],
  ])('%s is whole at once and stays', async (_name, Piece) => {
    await renderScreen(Piece);
    await advance(48);
    await calm();
    const still = look();
    expect(still.length).toBeGreaterThan(0);
    for (const style of still) expect(style).toMatch(/^1?\|(|scale\(1\)|translateY\(0px\))$/);
    await advance(2500);
    expect(look()).toEqual(still);
  });

  it('a button under the finger stops sinking, and comes back up when released', async () => {
    await renderScreen(() => <View><Button title="Pedir" onPress={() => {}} /></View>);
    const button = getButton('Pedir');
    await act(async () => { button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, buttons: 1 })); });
    // Pressable waits 50 ms before it says the finger is down.
    await advance(50);
    await advance(32);
    await calm();
    const held = button.style.transform;
    expect(held).toMatch(/scale\(0\.9\d*\)/);
    await advance(500);
    expect(button.style.transform).toBe(held);
    await act(async () => { button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true })); });
    await advance(300);
    expect(button.style.transform).toBe('scale(1)');
  });

  it('the radar of a search stops: it started itself again at each end', async () => {
    await renderScreen(() => <DriverInfoMiniCard drivers={[]} isSearching pickupAddress="El Capitolio" />);
    await advance(900);
    const moving = look();
    await advance(100);
    expect(look()).not.toEqual(moving);
    await calm();
    const still = look();
    await advance(5000);
    expect(look()).toEqual(still);
  });
});
