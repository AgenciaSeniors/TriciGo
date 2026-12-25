// ============================================================
// The opening (TG-457): it is long enough to be seen, leaves when its movement
// is over and the app is ready, never holds it past 3 s, never covers it by
// accident, and does not move with "reduce motion".
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Animated, Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';
import { bootMotion, configureMotion, getMotionLevel, OPENING_CAP_MS, OPENING_EXIT, openingCovers, OpeningSplash, resetMotionForTests, startMotion, OPENING_DRAW_CAP_MS, useOpeningDrawn, useOpeningVisible } from '@tricigo/ui/motion';
import { openingLayout, openingTracks, OPENING_MS, OPENING_SETTLE_MS, OPENING_STILL_MS, track, type Box, type Curve } from '@tricigo/ui/motion/openingTimeline';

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
        <OpeningSplash visible={visible} onMoved={onMoved} tagline="Cuba" pinSource={image} wordmarkSource={image} onMeasured={onMeasured} />
      ) : null}
    </>
  );
}

const part = (name: string) => document.querySelector<HTMLElement>(`[data-testid="${name}"]`);
const opening = () => part('opening');
/** How far a part has moved along its own direction. */
const shift = (name: string) => Number(/translate[XY]\((-?[\d.]+)px\)/.exec(part(name)!.style.transform)?.[1]);
const seesThrough = () => getComputedStyle(opening()!).backgroundColor === 'rgba(0, 0, 0, 0)';
/** Still taking the touches: the app under it cannot be used yet. */
const blocks = () => !!opening() && getComputedStyle(opening()!).pointerEvents !== 'none';

/** How long it takes to leave the screen, at this level. */
const exitMs = (level: keyof typeof OPENING_EXIT) => OPENING_EXIT[level].doorsMs + OPENING_EXIT[level].fadeMs + 60;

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
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 390, height: 844, scale: 3, fontScale: 1 });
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
  it('a weak phone, or reduce motion, gets a short fade and no bolt', async () => {
    await boot({ reduceMotion: true });
    await renderScreen(App, { ready: true });
    expect(opening()).not.toBeNull();
    expect(part('opening-cover')).toBeNull();
    expect(part('opening-door-right')).toBeNull();
    await advance(OPENING_MS.basic - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
  });

  it('the bolt strikes and the screen opens in two, with the app behind', async () => {
    await boot();
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full - 30);
    // Struck and still shut: nothing of the app shows.
    expect(shift('opening-cover')).toBeGreaterThan(0);
    expect(shift('opening-door-left')).toBeCloseTo(0);
    expect(shift('opening-door-right')).toBeCloseTo(0);
    expect(seesThrough()).toBe(false);
    await advance(60);
    await advance(OPENING_EXIT.full.doorsMs / 2);
    expect(shift('opening-door-left')).toBeLessThan(-50);
    expect(shift('opening-door-right')).toBeGreaterThan(50);
    expect(seesThrough()).toBe(true);
    // The two halves leave: the opening itself never fades over the app.
    expect(getComputedStyle(opening()!).opacity).toBe('1');
  });

  it('covers what Android leaves out of the window: its own bars', async () => {
    vi.mocked(Dimensions.get).mockImplementation((dim) => ({ width: 390, height: dim === 'screen' ? 844 : 760, scale: 3, fontScale: 1 }));
    await boot();
    await renderScreen(App, { ready: true });
    const square = part('opening-door-left')!.parentElement!;
    expect(parseFloat(square.style.height)).toBe(2 * openingLayout(390, 844).far);
    // Placed from the centre that is drawn, not from half the window.
    expect(square.style.marginTop).toBe(`-${openingLayout(390, 844).far}px`);
  });

  it('an app that is not ready in time leaves no piece of the opening in the middle', async () => {
    await boot();
    await renderScreen(App, { ready: true });
    // What hides the bolt until it strikes leaves with a door, struck or not.
    expect(part('opening-cover')!.closest('[data-testid="opening-door-left"]')).not.toBeNull();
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
    // In its place, not where the change caught it: the bolt is all there.
    expect(shift('opening-cover')).toBeGreaterThan(844);
    await advance(200);
    expect(styles()).toEqual(placed);
    // Nothing left to see: it leaves, with a fade and the doors shut.
    expect(blocks()).toBe(false);
    expect(shift('opening-door-right')).toBeCloseTo(0);
    expect(seesThrough()).toBe(false);
    await advance(exitMs('basic'));
    expect(opening()).toBeNull();
    // Half an opening says nothing about how fast the phone is.
    expect(measured).not.toHaveBeenCalled();
  });

  it('reduce motion turned on while the doors open does not cover the app again', async () => {
    await boot();
    await renderScreen(App, { ready: true });
    await advance(OPENING_MS.full + 20);
    await advance(300);
    expect(shift('opening-door-right')).toBeGreaterThan(50);
    expect(seesThrough()).toBe(true);
    await act(async () => { turnReduceMotion(true); });
    expect(seesThrough()).toBe(true);
    await advance(exitMs('basic'));
    expect(opening()).toBeNull();
  });

  it('a 3 GB phone gets the bolt and leaves with a fade, without the two halves', async () => {
    await boot({ gb: 2.8 });
    await renderScreen(App, { ready: true });
    expect(part('opening-cover')).not.toBeNull();
    expect(part('opening-door-right')).toBeNull();
    await advance(OPENING_MS.simple - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
    expect(seesThrough()).toBe(false);
    await advance(exitMs('simple'));
    expect(opening()).toBeNull();
  });

  it('every part finishes inside its own time and ends in its place', () => {
    for (const [name, { inputRange, outputRange }] of Object.entries(openingTracks())) {
      expect(inputRange.length, name).toBe(outputRange.length);
      expect(inputRange[0], name).toBeGreaterThanOrEqual(0);
      expect(inputRange.at(-1), name).toBeLessThanOrEqual(1);
      for (let i = 1; i < inputRange.length; i++) expect(inputRange[i]!, name).toBeGreaterThan(inputRange[i - 1]!);
      expect([outputRange[0], outputRange.at(-1)], name).toEqual([0, 1]);
    }
  });

  // Eduardo could not see it at 800 ms (the movement was over at 620). These are
  // the times of the proposal he chose.
  it('it can be seen: still under the native splash, then slow enough, then a moment complete', () => {
    const moments = Object.values(openingTracks()).map(({ inputRange }) => ({ from: inputRange[0]! * OPENING_MS.full, to: inputRange.at(-1)! * OPENING_MS.full }));
    expect(Math.min(...moments.map(({ from }) => from))).toBeCloseTo(OPENING_STILL_MS);
    for (const { from, to } of moments) expect(to - from).toBeGreaterThanOrEqual(300);
    // The whole name is read before the bolt strikes, and the bolt before the doors open.
    const [aside, strike] = moments;
    expect(strike!.from - aside!.to).toBeGreaterThanOrEqual(400);
    expect(OPENING_MS.full - strike!.to).toBeGreaterThanOrEqual(250);
    expect(OPENING_MS).toEqual({ full: 2000, simple: 2000, basic: 1350 });
    expect(OPENING_CAP_MS).toBeGreaterThan(OPENING_MS.full + 400);
  });

  it('a track follows its curve: slow at both ends, or faster and faster', () => {
    const middle = (curve: Curve) => {
      const { inputRange, outputRange } = track(100, [[0, 0], [100, 1, curve]]);
      const at = (t: number) => outputRange[inputRange.findIndex((v) => Math.abs(v - t) < 1e-9)]!;
      return [at(0.25), at(0.5), at(0.75)];
    };
    const [early, half, late] = middle('inOut');
    expect(early).toBeLessThan(0.1);
    expect(half).toBeCloseTo(0.5);
    expect(late).toBeGreaterThan(0.9);
    expect(middle('in')[1]).toBeCloseTo(0.25);
  });
});

// The two halves are solid pieces turned with the bolt. Whatever the screen,
// shut they cover all of it and open they leave none of it covered.
describe('the two halves on every screen', () => {
  const screens = [[320, 568], [360, 640], [360, 800], [390, 844], [412, 915], [430, 932], [600, 960], [800, 1280], [844, 390]] as const;
  type Layout = ReturnType<typeof openingLayout>;
  /** A point of the screen, from its centre, on the axes of the bolt. */
  const onBolt = (layout: Layout, x: number, y: number) => {
    const turn = (layout.angle * Math.PI) / 180;
    const dx = x - layout.boltX;
    return [dx * Math.cos(turn) + y * Math.sin(turn), y * Math.cos(turn) - dx * Math.sin(turn)] as const;
  };
  const inside = (box: Box, u: number, v: number) => u >= box.left && u <= box.left + box.width && v >= box.top && v <= box.top + box.height;
  const points = (w: number, h: number) => {
    const list: Array<readonly [number, number]> = [];
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 80; j++) list.push([w * (i / 40 - 0.5), h * (j / 80 - 0.5)]);
    return list;
  };

  it.each(screens)('%i x %i', (width, height) => {
    const layout = openingLayout(width, height);
    const left = [...layout.left, ...layout.bolt, layout.cover];
    const right = [...layout.right, ...layout.edge];
    for (const [x, y] of points(width, height)) {
      const [u, v] = onBolt(layout, x, y);
      const where = `${x}, ${y}`;
      expect([...layout.left, ...layout.right].some((box) => inside(box, u, v)), `shut at ${where}`).toBe(true);
      expect(left.some((box) => inside(box, u + layout.leftTravel, v)), `left half gone at ${where}`).toBe(false);
      expect(right.some((box) => inside(box, u - layout.rightTravel, v)), `right half gone at ${where}`).toBe(false);
      // Until it strikes, nothing of the bolt shows; struck, all of it does.
      if (layout.bolt.some((box) => inside(box, u, v))) {
        expect(inside(layout.cover, u, v), `hidden at ${where}`).toBe(true);
        expect(inside(layout.cover, u, v - layout.coverTravel), `struck at ${where}`).toBe(false);
      }
      // The orange edge of the right half waits under the left one.
      if (layout.edge.some((box) => inside(box, u, v))) expect(layout.left.some((box) => inside(box, u, v)), `edge at ${where}`).toBe(true);
    }
  });

  it.each(screens)('the pin and the name fit in %i x %i, on each side of the bolt', (width, height) => {
    const layout = openingLayout(width, height);
    const { pin, name, window: opened } = layout;
    expect(pin.x - pin.glyph.width / 2).toBeGreaterThan(-width / 2);
    expect(name.x + name.width / 2).toBeLessThan(width / 2);
    // Behind the edge of its window at the start, whole inside it at the end.
    expect(name.inWindow + name.hidden + name.width / 2).toBeLessThan(-opened.width / 2);
    expect(Math.abs(name.inWindow) + name.width / 2).toBeLessThan(opened.width / 2);
    // At the start the window opens to the right of the pin, which is in the centre.
    expect(opened.x + opened.shift - opened.width / 2).toBeGreaterThan(pin.glyph.width / 2);
    // The pin is a drop: a circle above, narrower and narrower down to its tip.
    const radius = pin.glyph.width / 2;
    const middle = radius - pin.glyph.height / 2;
    for (let i = 0; i <= 20; i++) {
      const y = pin.glyph.height * (i / 20 - 0.5);
      const toEdge = y < middle ? radius : pin.glyph.height / 2 - middle;
      const [u, v] = onBolt(layout, pin.x + radius * Math.sqrt(Math.max(0, 1 - ((y - middle) / toEdge) ** 2)), y);
      expect(u, 'the pin, on the left').toBeLessThan(layout.bolt.find((box) => inside({ ...box, left: -1e4, width: 2e4 }, u, v))!.left - 4);
    }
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
      <OpeningSplash visible={visible} playing={drawn} onPinLoad={onPinLoad} onMoved={onMoved} tagline="Cuba" pinSource={image} wordmarkSource={image} />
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
