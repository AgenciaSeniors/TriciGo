// ============================================================
// The opening (TG-457): it is long enough to be seen, leaves when its movement
// is over and the app is ready, never holds it past 3 s, never covers it by
// accident, and does not move with "reduce motion".
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Animated } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';
import { bootMotion, configureMotion, getMotionLevel, OPENING_CAP_MS, OPENING_EXIT, openingCovers, OpeningSplash, resetMotionForTests, startMotion, OPENING_DRAW_CAP_MS, useOpeningDrawn, useOpeningVisible } from '@tricigo/ui/motion';
import { openingTracks, OPENING_MS, OPENING_SETTLE_MS, OPENING_STILL_MS, track } from '@tricigo/ui/motion/openingTimeline';

const GB = 1024 ** 3;
const phone = (gb: number) => ({ os: 'android', totalMemory: gb * GB, apiLevel: 34, yearClass: null });
const image = { uri: 'x.png' };

let setReady: (ready: boolean) => void;
let setStarted: (started: boolean) => void;

function App({ ready: initialReady, started: initialStarted = true, onMeasured }: { ready: boolean; started?: boolean; onMeasured?: (slow: boolean) => void }) {
  const [ready, changeReady] = React.useState(initialReady);
  const [started, changeStarted] = React.useState(initialStarted);
  setReady = changeReady;
  setStarted = changeStarted;
  const [visible, onMoved] = useOpeningVisible(started, ready);
  return (
    <>
      <Text>{ready ? 'Inicio' : 'Cargando'}</Text>
      {started ? (
        <OpeningSplash visible={visible} onMoved={onMoved} tagline="Cuba" pinSource={image} wordmarkSource={image} vehicleSource={image} onMeasured={onMeasured} />
      ) : null}
    </>
  );
}

const opening = () => document.querySelector<HTMLElement>('[data-testid="opening"]');
/** Still taking the touches: the app under it cannot be used yet. */
const blocks = () => !!opening() && getComputedStyle(opening()!).pointerEvents !== 'none';

/** How long it takes to leave the screen, at this level. */
const exitMs = (level: keyof typeof OPENING_EXIT) => OPENING_EXIT[level].fadeDelayMs + OPENING_EXIT[level].fadeMs + 60;

let turnReduceMotion: (on: boolean) => void;

async function boot(options: { gb?: number; reduceMotion?: boolean } = {}) {
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_name: string, handler: (on: boolean) => void) => {
    turnReduceMotion = handler;
    return { remove: () => {} };
  }) as never);
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(options.reduceMotion ?? false);
  configureMotion({ device: phone(options.gb ?? 6), slowOpenings: 0 });
  await act(async () => { startMotion(); });
}

beforeEach(() => {
  resetMotionForTests();
  vi.useFakeTimers();
  playTimings();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('how long the opening stays', () => {
  it('an app that is ready waits only for the movement to finish', async () => {
    await boot();
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full - 20);
    expect(blocks()).toBe(true);
    await advance(30);
    expect(blocks()).toBe(false);
    expect(document.querySelector('[data-testid="opening-wave"]')).not.toBeNull();
    await advance(exitMs('full'));
    expect(opening()).toBeNull();
    expect(screenText()).toContain('Inicio');
  });

  it('an app that gets ready late is uncovered once its first screen is chosen', async () => {
    await boot();
    await renderScreen(App, { ready: false });
    await advance(OPENING_MS.full + 100);
    await act(async () => { setReady(true); });
    // The redirect to the login or the sign-up runs after this commit.
    expect(blocks()).toBe(true);
    await advance(OPENING_SETTLE_MS - 20);
    expect(blocks()).toBe(true);
    await advance(30);
    expect(blocks()).toBe(false);
  });

  it('leaves after its last part, however late the movement started', async () => {
    await boot();
    // The interface thread is busy with the first screen: the movement starts 400 ms late.
    const timing = vi.mocked(Animated.timing);
    const real = timing.getMockImplementation()!;
    timing.mockImplementation((value, config) => {
      const animation = real(value, config);
      let late: ReturnType<typeof setTimeout>;
      return { ...animation, start: (done) => { late = setTimeout(() => animation.start(done), 400); }, stop: () => { clearTimeout(late); animation.stop(); } };
    });
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full + 380);
    expect(blocks()).toBe(true);
    await advance(50);
    expect(blocks()).toBe(false);
  });

  it('an app that never gets ready is not covered past the cap', async () => {
    await boot();
    await renderScreen(App, { ready: false });
    await advance(OPENING_CAP_MS - 10);
    expect(blocks()).toBe(true);
    await advance(20);
    expect(blocks()).toBe(false);
    await advance(exitMs('full'));
    expect(opening()).toBeNull();
    expect(screenText()).toContain('Cargando');
  });

  it('counts from when it is drawn, not from the wait for the fonts', async () => {
    await boot();
    await renderScreen(App, { ready: true, started: false });
    await advance(5000);
    await act(async () => { setStarted(true); });
    expect(blocks()).toBe(true);
    await advance(OPENING_MS.full + 20);
    expect(blocks()).toBe(false);
  });

  it('does not come back when the app loads again', async () => {
    await boot();
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full + 1000);
    await act(async () => { setReady(false); });
    await advance(OPENING_CAP_MS);
    expect(opening()).toBeNull();
  });
});

describe('what each phone sees', () => {
  it('a weak phone, or reduce motion, gets a short fade and no vehicle', async () => {
    await boot({ reduceMotion: true });
    await renderScreen(App, { ready: true });
    expect(opening()).not.toBeNull();
    expect(document.querySelector('[data-testid="opening-vehicle"]')).toBeNull();
    await advance(OPENING_MS.basic - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
  });

  it('reduce motion turned on while it plays stops everything in its place', async () => {
    await boot();
    const measured = vi.fn();
    await renderScreen(App, { ready: true, onMeasured: measured });
    await advance(OPENING_STILL_MS + 200);
    const styles = () => Array.from(opening()!.querySelectorAll<HTMLElement>('*')).map((node) => node.style.transform);
    const moving = styles();
    await advance(32);
    expect(styles()).not.toEqual(moving);

    await act(async () => { turnReduceMotion(true); });
    const placed = styles();
    await advance(200);
    expect(styles()).toEqual(placed);
    // In its place, not where the change caught it.
    expect(document.querySelector<HTMLElement>('[data-testid="opening-vehicle"]')!.style.transform).toContain('translateX(0px)');
    // Nothing left to see: it leaves, with a fade and no wave.
    expect(blocks()).toBe(false);
    expect(document.querySelector('[data-testid="opening-wave"]')).toBeNull();
    await advance(exitMs('basic'));
    expect(opening()).toBeNull();
    // Half an opening says nothing about how fast the phone is.
    expect(measured).not.toHaveBeenCalled();
  });

  it('a 3 GB phone gets the shorter version', async () => {
    await boot({ gb: 2.8 });
    await renderScreen(App, { ready: true });
    expect(document.querySelector('[data-testid="opening-vehicle"]')).not.toBeNull();
    await advance(OPENING_MS.simple - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
  });

  it('every part finishes inside its own time and ends in its place', () => {
    for (const level of ['full', 'simple'] as const) {
      const tracks = openingTracks(level);
      for (const [name, { inputRange, outputRange }] of Object.entries(tracks)) {
        expect(inputRange.length, name).toBe(outputRange.length);
        expect(inputRange[0], name).toBeGreaterThanOrEqual(0);
        expect(inputRange.at(-1), name).toBeLessThanOrEqual(1);
        for (let i = 1; i < inputRange.length; i++) expect(inputRange[i]!, name).toBeGreaterThan(inputRange[i - 1]!);
      }
      expect(tracks.vehicleX.outputRange.at(-1)).toBeCloseTo(0);
      expect(tracks.pinScale.outputRange.at(-1)).toBeCloseTo(1);
      // The drawing looks to the left: it has to come in from the right.
      expect(tracks.vehicleX.outputRange[0]).toBeGreaterThan(0);
    }
  });

  // Eduardo could not see it at 800 ms (the movement was over at 620). These are
  // the times of the preview that was approved.
  it('it can be seen: still under the native splash, then slow enough, then a moment complete', () => {
    const moments = (level: 'full' | 'simple') => Object.entries(openingTracks(level))
      .filter(([, { outputRange }]) => new Set(outputRange).size > 1)
      .map(([name, { inputRange }]) => ({ name, from: inputRange[0]! * OPENING_MS[level], to: inputRange.at(-1)! * OPENING_MS[level] }));
    for (const level of ['full', 'simple'] as const) {
      const parts = moments(level);
      expect(Math.min(...parts.map((part) => part.from)), level).toBeGreaterThanOrEqual(OPENING_STILL_MS);
      expect(OPENING_MS[level] - Math.max(...parts.map((part) => part.to)), level).toBeGreaterThanOrEqual(250);
      for (const part of parts.filter(({ name }) => name !== 'vehicleOpacity')) expect(part.to - part.from, `${level} ${part.name}`).toBeGreaterThanOrEqual(300);
    }
    expect(OPENING_MS).toEqual({ full: 2350, simple: 1820, basic: 1350 });
    expect(OPENING_CAP_MS).toBeGreaterThan(OPENING_MS.full + 400);
  });

  it('a track eases out: past half the way at half the time', () => {
    const { inputRange, outputRange } = track(100, [[0, 0], [100, 1]]);
    expect(inputRange[3]).toBeCloseTo(0.5);
    expect(outputRange[3]).toBeGreaterThan(0.8);
  });
});

describe('a phone that stutters', () => {
  const memory = () => {
    const data = new Map<string, string>();
    return { data, getItem: async (key: string) => data.get(key) ?? null, setItem: async (key: string, value: string) => { data.set(key, value); } };
  };
  async function open(storage: ReturnType<typeof memory>, slow: boolean, version = '2.0.0') {
    resetMotionForTests();
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    const report = bootMotion({ device: phone(6), version, storage });
    await advance(0);
    const level = getMotionLevel();
    report(slow);
    await advance(0);
    return level;
  }

  it('goes one level down after two slow openings in a row, not after one', async () => {
    const storage = memory();
    expect(await open(storage, true)).toBe('full');
    expect(await open(storage, true)).toBe('full');
    expect(await open(storage, false)).toBe('simple');
  });

  it('stays down for the whole version: a lighter opening always runs well', async () => {
    const storage = memory();
    await open(storage, true);
    await open(storage, true);
    for (let i = 0; i < 4; i++) expect(await open(storage, false)).toBe('simple');
    expect(await open(storage, false, '2.0.1')).toBe('full');
  });

  it('a good opening in between starts the count again, and so does a new version', async () => {
    const storage = memory();
    await open(storage, true);
    await open(storage, false);
    await open(storage, true);
    expect(await open(storage, true)).toBe('full');
    expect(await open(storage, false, '2.0.1')).toBe('full');
  });

  it('a broken or missing storage changes nothing', async () => {
    const storage = memory();
    storage.data.set('@tricigo/motion_slow_openings', '{not json');
    expect(await open(storage, true)).toBe('full');
  });
});

describe('from the native splash to the opening', () => {
  const hideNative = vi.fn();
  function Root({ mounted = true }: { mounted?: boolean }) {
    const [drawn, onPinLoad] = useOpeningDrawn(mounted, hideNative);
    const [visible, onMoved] = useOpeningVisible(drawn, true);
    return mounted ? (
      <OpeningSplash visible={visible} playing={drawn} onPinLoad={onPinLoad} onMoved={onMoved} tagline="Cuba" pinSource={image} wordmarkSource={image} vehicleSource={image} />
    ) : null;
  }
  beforeEach(() => { hideNative.mockClear(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('the native splash stays until the pin is drawn, and nothing moves under it', async () => {
    await boot();
    const timing = vi.mocked(Animated.timing);
    timing.mockClear();
    await renderScreen(Root);
    await advance(OPENING_DRAW_CAP_MS - 20);
    expect(hideNative).not.toHaveBeenCalled();
    expect(timing).not.toHaveBeenCalled();
  });

  it('a pin that never loads does not keep the native splash', async () => {
    await boot();
    await renderScreen(Root);
    await advance(OPENING_DRAW_CAP_MS + 10);
    expect(hideNative).toHaveBeenCalledTimes(1);
    await advance(OPENING_MS.full - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
  });

  it('it waits for the fonts, not from the first render', async () => {
    await boot();
    await renderScreen(Root, { mounted: false });
    await advance(5000);
    expect(hideNative).not.toHaveBeenCalled();
  });

  it('hides it as soon as the pin is drawn, once, and the movement counts from there', async () => {
    vi.stubGlobal('Image', class {
      onload: ((event: unknown) => void) | null = null;
      set src(_uri: string) { setTimeout(() => this.onload?.({}), 100); }
    });
    await boot();
    await renderScreen(Root);
    await advance(80);
    expect(hideNative).not.toHaveBeenCalled();
    await advance(40);
    expect(hideNative).toHaveBeenCalledTimes(1);
    await advance(OPENING_MS.full - 60);
    expect(blocks()).toBe(true);
    await advance(100);
    expect(blocks()).toBe(false);
    await advance(OPENING_DRAW_CAP_MS);
    expect(hideNative).toHaveBeenCalledTimes(1);
  });
});

describe('what opens by itself at the start', () => {
  const storage = { getItem: async () => null, setItem: async () => {} };

  it('knows about the opening before anything is drawn, and until it has left', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    expect(openingCovers()).toBe(false);
    bootMotion({ device: phone(6), version: '2.0.0', storage });
    expect(openingCovers()).toBe(true);
    await advance(0);
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full + 20);
    // Leaving, still on screen.
    expect(blocks()).toBe(false);
    expect(openingCovers()).toBe(true);
    await advance(exitMs('full'));
    expect(openingCovers()).toBe(false);
  });

  it('an opening that breaks does not leave anything waiting', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    bootMotion({ device: phone(6), version: '2.0.0', storage });
    await advance(0);
    const app = await renderScreen(App, { ready: true });
    await app.unmount();
    expect(openingCovers()).toBe(false);
  });
});
