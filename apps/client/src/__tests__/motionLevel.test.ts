// The motion level of a phone (TG-457): what it can move, decided once per start.
import { describe, expect, it } from 'vitest';
import { deviceMotionLevel, openingWasSlow, resolveMotionLevel } from '@tricigo/ui/motion/level';

const GB = 1024 ** 3;
const android = (totalMemory: number | null, apiLevel: number | null = 34) => ({ os: 'android', totalMemory, apiLevel, yearClass: null });
const ios = (yearClass: number | null) => ({ os: 'ios', totalMemory: 4 * GB, apiLevel: null, yearClass });

describe('deviceMotionLevel', () => {
  it('goes by the memory Android reports, which is less than the box says', () => {
    // A "4 GB" phone reports about 3.6 GB, a "3 GB" one 2.8 and a "2 GB" one 1.9.
    expect(deviceMotionLevel(android(3.6 * GB))).toBe('full');
    expect(deviceMotionLevel(android(2.8 * GB))).toBe('simple');
    expect(deviceMotionLevel(android(1.9 * GB))).toBe('simple');
    expect(deviceMotionLevel(android(1.4 * GB))).toBe('basic');
  });

  it('keeps an old Android on fades whatever its memory', () => {
    expect(deviceMotionLevel(android(6 * GB, 27))).toBe('basic');
    expect(deviceMotionLevel(android(6 * GB, 28))).toBe('full');
  });

  it('goes by the year of the model on iPhone', () => {
    expect(deviceMotionLevel(ios(2021))).toBe('full');
    expect(deviceMotionLevel(ios(2017))).toBe('simple');
    // A model newer than the installed expo-device has no year.
    expect(deviceMotionLevel(ios(null))).toBe('full');
  });

  it('does not guess full on an Android that does not say its memory', () => {
    expect(deviceMotionLevel(android(null))).toBe('simple');
  });
});

describe('resolveMotionLevel', () => {
  it('reduce motion always wins, and so does not knowing it yet', () => {
    expect(resolveMotionLevel({ deviceLevel: 'full', reduceMotion: true, slowOpenings: 0 })).toBe('basic');
    expect(resolveMotionLevel({ deviceLevel: 'full', reduceMotion: null, slowOpenings: 0 })).toBe('basic');
    expect(resolveMotionLevel({ deviceLevel: 'full', reduceMotion: false, slowOpenings: 0 })).toBe('full');
  });

  it('two slow openings in a row lower the phone one level, one does not', () => {
    const at = (deviceLevel: 'full' | 'simple' | 'basic', slowOpenings: number) =>
      resolveMotionLevel({ deviceLevel, reduceMotion: false, slowOpenings });
    expect(at('full', 1)).toBe('full');
    expect(at('full', 2)).toBe('simple');
    expect(at('simple', 2)).toBe('basic');
    expect(at('basic', 5)).toBe('basic');
  });
});

describe('openingWasSlow', () => {
  const frames = (ms: number, count: number) => Array.from({ length: count }, () => ms);

  it('60 and 30 frames per second are fine', () => {
    expect(openingWasSlow(frames(16.7, 48))).toBe(false);
    expect(openingWasSlow(frames(33.4, 24))).toBe(false);
  });

  it('one long frame while the app loads is not a slow phone', () => {
    expect(openingWasSlow([...frames(16.7, 38), 160])).toBe(false);
  });

  it('a quarter of the time or more in frames over 50 ms is slow', () => {
    expect(openingWasSlow([...frames(16.7, 24), 120, 140, 140])).toBe(true);
    expect(openingWasSlow(frames(90, 9))).toBe(true);
  });

  it('too few frames to tell is not slow', () => {
    expect(openingWasSlow([])).toBe(false);
    expect(openingWasSlow([300])).toBe(false);
  });
});
