// ============================================================
// The shared motion base (TG-457): one place decides whether the phone moves
// things, and every component asks it.
// ============================================================

import { act, useState } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, holdAndRelease, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Button } from '@tricigo/ui/Button';
import { AnimatedCard } from '@tricigo/ui/AnimatedCard';
import { Skeleton } from '@tricigo/ui/Skeleton';
import { Text } from '@tricigo/ui/Text';
import { TripProgressBar } from '@tricigo/ui/TripProgressBar';
import { configureMotion, getMotionLevel, Motion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';

const GB = 1024 ** 3;
const PHONE = { os: 'android', totalMemory: 6 * GB, apiLevel: 34, yearClass: null };

let reduceMotion: boolean;
let onReduceMotion: ((on: boolean) => void) | null;
let spring: ReturnType<typeof vi.spyOn>;
let timing: ReturnType<typeof vi.spyOn>;
let loop: ReturnType<typeof vi.spyOn>;

async function boot() {
  configureMotion({ device: PHONE, slowOpenings: 0 });
  await act(async () => { startMotion(); });
}

beforeEach(() => {
  resetMotionForTests();
  reduceMotion = false;
  onReduceMotion = null;
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockImplementation(() => Promise.resolve(reduceMotion));
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((name: string, handler: (on: boolean) => void) => {
    if (name === 'reduceMotionChanged') onReduceMotion = handler;
    return { remove: () => { onReduceMotion = null; } };
  }) as never);
  spring = vi.spyOn(Animated, 'spring');
  timing = vi.spyOn(Animated, 'timing');
  loop = vi.spyOn(Animated, 'loop');
});

afterEach(() => { vi.restoreAllMocks(); });

describe('motion level', () => {
  it('is the lowest until the phone answers about reduce motion, then the device one', async () => {
    configureMotion({ device: PHONE, slowOpenings: 0 });
    expect(getMotionLevel()).toBe('basic');
    await act(async () => { startMotion(); });
    expect(getMotionLevel()).toBe('full');
  });

  it('follows the setting when it changes with the app open', async () => {
    await boot();
    await act(async () => { onReduceMotion!(true); });
    expect(getMotionLevel()).toBe('basic');
    await act(async () => { onReduceMotion!(false); });
    expect(getMotionLevel()).toBe('full');
  });

  it('a phone that cannot answer stays on the lowest level', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockRejectedValue(new Error('no module'));
    await boot();
    expect(getMotionLevel()).toBe('basic');
  });
});

describe('Motion, what the apps move with', () => {
  const read = (value: Animated.Value) => (value as Animated.Value & { __getValue(): number }).__getValue();

  it('with reduce motion it goes straight to the end and tells who waits', async () => {
    reduceMotion = true;
    await boot();
    const [a, b, c] = [new Animated.Value(0), new Animated.Value(0), new Animated.Value(0)];
    const done = vi.fn();
    Animated.parallel([
      Motion.timing(a, { toValue: 1, duration: 300, delay: 400, useNativeDriver: true }),
      Animated.sequence([
        Motion.spring(b, { toValue: 1.2, useNativeDriver: true }),
        Motion.spring(b, { toValue: 1, useNativeDriver: true }),
      ]),
      Motion.stagger(80, [Motion.timing(c, { toValue: 5, duration: 100, useNativeDriver: true })]),
    ]).start(done);
    expect([a, b, c].map(read)).toEqual([1, 1, 5]);
    // On its own too: some notices close when their animation ends.
    const closed = vi.fn();
    Motion.timing(a, { toValue: 0, duration: 200, useNativeDriver: true }).start(closed);
    expect(read(a)).toBe(0);
    expect(closed).toHaveBeenCalledWith({ finished: true });
    a.setValue(1);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done).toHaveBeenCalledWith({ finished: true });
    // A loop has no end to go to: it does not run.
    Motion.loop(Motion.timing(a, { toValue: 9, duration: 100, useNativeDriver: true })).start();
    expect(read(a)).toBe(1);
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
    expect(loop).not.toHaveBeenCalled();
  });

  it('on any other phone it is Animated', async () => {
    await boot();
    const value = new Animated.Value(0);
    const config = { toValue: 1, duration: 300, useNativeDriver: true };
    Motion.timing(value, config).start();
    expect(timing).toHaveBeenCalledWith(value, config);
  });
});

describe('TripProgressBar', () => {
  const props = (progressPercent: number) => ({ progressPercent, distanceRemainingKm: '3.2', etaMinutes: 8, arrivalTime: null });
  let setProgress: (percent: number) => void;
  function Bar() {
    const [percent, change] = useState(10);
    setProgress = change;
    return <TripProgressBar {...props(percent)} />;
  }
  const width = () => document.querySelector<HTMLElement>('[role="progressbar"] [style*="width: "]')!.style.width;

  it('with reduce motion the bar is where the trip is, without the way there', async () => {
    reduceMotion = true;
    await boot();
    await renderScreen(Bar);
    await act(async () => { setProgress(70); });
    expect(screenText()).toContain('70%');
    expect(width()).toBe('70%');
    expect(spring).not.toHaveBeenCalled();
  });

  it('on any other phone it still slides', async () => {
    await boot();
    await renderScreen(Bar);
    await act(async () => { setProgress(70); });
    expect(spring).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ toValue: 70 }));
  });
});

describe('Button', () => {
  it('sinks while pressed and still fires once', async () => {
    await boot();
    const onPress = vi.fn();
    await renderScreen(() => <Button title="Pedir" onPress={onPress} />);
    await holdAndRelease(getButton('Pedir'));
    expect(onPress).toHaveBeenCalledTimes(1);
    const targets = timing.mock.calls.map(([, config]: any) => config.toValue);
    expect(targets).toEqual([0.97, 1]);
    expect(timing.mock.calls.every(([, config]: any) => config.useNativeDriver)).toBe(true);
  });

  it('does not move with reduce motion on, and keeps the caller press handlers', async () => {
    reduceMotion = true;
    await boot();
    const onPressIn = vi.fn();
    const onPress = vi.fn();
    await renderScreen(() => <Button title="Pedir" onPress={onPress} onPressIn={onPressIn} />);
    await holdAndRelease(getButton('Pedir'));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(timing).not.toHaveBeenCalled();
    expect(spring).not.toHaveBeenCalled();
  });

  it('a disabled button neither moves nor fires', async () => {
    await boot();
    const onPress = vi.fn();
    await renderScreen(() => <Button title="Pedir" disabled onPress={onPress} />);
    await holdAndRelease(getButton('Pedir'));
    expect(onPress).not.toHaveBeenCalled();
    expect(timing).not.toHaveBeenCalled();
  });
});

describe('entrances and loops', () => {
  it('a card never waits more than 160 ms nor takes more than 220', async () => {
    await boot();
    await renderScreen(() => <AnimatedCard delay={600} duration={400}><Text>Datos</Text></AnimatedCard>);
    expect(timing.mock.calls.length).toBeGreaterThan(0);
    for (const [, config] of timing.mock.calls as any[]) {
      expect(config.delay).toBeLessThanOrEqual(160);
      expect(config.duration).toBeLessThanOrEqual(220);
    }
  });

  it('with reduce motion the card is simply there and the skeleton is still', async () => {
    reduceMotion = true;
    await boot();
    const { container } = await renderScreen(() => (
      <><AnimatedCard delay={300}><Text>Datos</Text></AnimatedCard><Skeleton /></>
    ));
    expect(screenText()).toContain('Datos');
    expect(timing).not.toHaveBeenCalled();
    expect(loop).not.toHaveBeenCalled();
    const card = container.querySelector('div > div') as HTMLElement;
    expect(card.style.opacity === '' || card.style.opacity === '1').toBe(true);
  });
});
