// ============================================================
// The first opening on a phone (TG-457): the pin hops from vehicle to vehicle.
// It plays once and never again, whatever happens, and the hops land where the
// drawing says on every screen.
// ============================================================

import React, { act } from 'react';
import { AccessibilityInfo, Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playTimings } from '@tricigo/screen-test/animated';
import { advance, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { Text } from '@tricigo/ui/Text';
import { bootMotion, OPENING_CAP_MS, OPENING_EXIT, OPENING_MS, OpeningSplash, resetMotionForTests, useOpeningVisible } from '@tricigo/ui/motion';
import { HOPS_EXIT_MS, HOPS_MS, hopsLayout, hopsTracks, LANDINGS } from '@tricigo/ui/motion/hopsTimeline';
import { OPENING_STILL_MS, type Track } from '@tricigo/ui/motion/openingTimeline';

const GB = 1024 ** 3;
const phone = (gb: number) => ({ os: 'android', totalMemory: gb * GB, apiLevel: 34, yearClass: null });
const image = { uri: 'x.png' };
const vehicles = { moto: image, auto: image, triciclo: image };

function App({ onMeasured }: { onMeasured?: (slow: boolean) => void }) {
  const [visible, onMoved] = useOpeningVisible(true, true);
  return (
    <>
      <Text>Inicio</Text>
      <OpeningSplash visible={visible} onMoved={onMoved} tagline="Cuba" pinSource={image} wordmarkSource={image} vehicles={vehicles} onMeasured={onMeasured} />
    </>
  );
}

const part = (name: string) => document.querySelector<HTMLElement>(`[data-testid="${name}"]`);
const blocks = () => !!part('opening') && getComputedStyle(part('opening')!).pointerEvents !== 'none';
const shift = (name: string) => Number(/translateX\((-?[\d.]+)px\)/.exec(part(name)!.style.transform)?.[1]);

const memory = () => {
  const data = new Map<string, string>();
  return { data, getItem: async (key: string) => data.get(key) ?? null, setItem: vi.fn(async (key: string, value: string) => { data.set(key, value); }) };
};
let turnReduceMotion: (on: boolean) => void;
/** A start of the app on a phone that keeps `storage` from one to the next. */
async function start(storage: { getItem(key: string): Promise<string | null>; setItem(key: string, value: string): Promise<unknown> }, options: { gb?: number; reduceMotion?: boolean } = {}) {
  resetMotionForTests();
  vi.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation(((_name: string, handler: (on: boolean) => void) => {
    turnReduceMotion = handler;
    return { remove: () => {} };
  }) as never);
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(options.reduceMotion ?? false);
  const report = bootMotion({ device: phone(options.gb ?? 6), version: '2.0.0', storage });
  await advance(0);
  return report;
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

describe('the first opening, once', () => {
  it('a phone that never saw it gets the hops, and the bolt from then on', async () => {
    const storage = memory();
    await start(storage);
    const first = await renderScreen(App);
    expect(part('opening-curtain')).not.toBeNull();
    expect(part('opening-cover')).toBeNull();
    await advance(HOPS_MS - 20);
    expect(blocks()).toBe(true);
    await advance(40);
    expect(blocks()).toBe(false);
    await advance(HOPS_EXIT_MS + 60);
    expect(part('opening')).toBeNull();
    expect(screenText()).toContain('Inicio');
    await first.unmount();

    for (let i = 0; i < 2; i++) {
      await start(storage);
      const next = await renderScreen(App);
      expect(part('opening-curtain')).toBeNull();
      expect(part('opening-cover')).not.toBeNull();
      await next.unmount();
    }
  });

  it('is remembered before it starts: an app that dies in it does not repeat it', async () => {
    const storage = memory();
    await start(storage);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    const first = await renderScreen(App);
    expect(part('opening-curtain')).not.toBeNull();
    await first.unmount();
    await start(storage);
    await renderScreen(App);
    expect(part('opening-curtain')).toBeNull();
  });

  it('a phone that cannot say whether it saw it gets the everyday one', async () => {
    await start({ getItem: () => Promise.reject(new Error('disk')), setItem: async () => {} });
    await renderScreen(App);
    expect(part('opening-curtain')).toBeNull();
    expect(part('opening-cover')).not.toBeNull();
  });

  it('a phone that cannot remember it gets the everyday one, every time', async () => {
    const full = { getItem: async () => null, setItem: vi.fn(() => Promise.reject(new Error('disk full'))) };
    for (let i = 0; i < 3; i++) {
      await start(full);
      const app = await renderScreen(App);
      expect(part('opening-curtain')).toBeNull();
      expect(part('opening-cover')).not.toBeNull();
      await app.unmount();
    }
    expect(full.setItem).toHaveBeenCalled();
  });

  it('nothing waits for the phone to remember it: late, it is still to come', async () => {
    const storage = memory();
    let written = () => {};
    const slow = { ...storage, setItem: vi.fn((key: string, value: string) => new Promise<void>((resolve) => {
      written = () => { storage.data.set(key, value); resolve(); };
    })) };
    await start(slow);
    const first = await renderScreen(App);
    expect(part('opening-curtain')).toBeNull();
    expect(part('opening-cover')).not.toBeNull();
    await advance(20);
    // The mark goes down at last, and it is taken back: nobody saw it.
    await act(async () => { written(); });
    await act(async () => { written(); });
    await first.unmount();
    await start(storage);
    await renderScreen(App);
    expect(part('opening-curtain')).not.toBeNull();
  });

  it('nothing waits for the answer: late, it is the everyday one and the first one is still to come', async () => {
    const storage = memory();
    let answer = () => {};
    const slow = { ...storage, getItem: (key: string) => new Promise<string | null>((resolve) => { answer = () => resolve(storage.data.get(key) ?? null); }) };
    await start(slow);
    await renderScreen(App);
    expect(part('opening-cover') ?? part('opening')).not.toBeNull();
    expect(part('opening-curtain')).toBeNull();
    await act(async () => { answer(); });
    expect(part('opening-curtain')).toBeNull();
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('with "reduce motion" it is the still one, and the hops are kept for later', async () => {
    const storage = memory();
    for (let i = 0; i < 2; i++) {
      await start(storage, { reduceMotion: true });
      const app = await renderScreen(App);
      expect(part('opening-curtain')).toBeNull();
      await advance(OPENING_MS.basic + 20);
      await advance(OPENING_EXIT.basic.fadeMs + 60);
      expect(part('opening')).toBeNull();
      await app.unmount();
    }
    await start(storage);
    await renderScreen(App);
    expect(part('opening-curtain')).not.toBeNull();
  });

  it('a 3 GB phone gets the hops too: they only slide', async () => {
    await start(memory(), { gb: 2.8 });
    await renderScreen(App);
    expect(part('opening-curtain')).not.toBeNull();
  });

  it('does not count as a slow opening: the first one after an install always is', async () => {
    const measured = vi.fn();
    await start(memory());
    await renderScreen(App, { onMeasured: measured });
    await advance(HOPS_MS + 20);
    await advance(HOPS_EXIT_MS + 60);
    expect(part('opening')).toBeNull();
    expect(measured).not.toHaveBeenCalled();
  });
});

describe('how the first opening leaves', () => {
  it('the tricycle takes the curtain with it, all of it', async () => {
    await start(memory());
    await renderScreen(App);
    await advance(HOPS_MS - 20);
    expect(shift('opening-curtain')).toBeCloseTo(0);
    await advance(40);
    await advance(HOPS_EXIT_MS - 30);
    expect(shift('opening-curtain')).toBeLessThan(-300);
    expect(getComputedStyle(part('opening')!).backgroundColor).toBe('rgba(0, 0, 0, 0)');
    expect(getComputedStyle(part('opening')!).opacity).toBe('1');
    // What has not come in yet is cut at the edge of the curtain, never over the app.
    expect(getComputedStyle(part('opening-row')!.closest<HTMLElement>('[data-testid="opening-scene"]')!).overflowX).toBe('hidden');
  });

  it('"reduce motion" turned on in the middle stops it and it fades', async () => {
    await start(memory());
    await renderScreen(App);
    await advance(1000);
    await act(async () => { turnReduceMotion(true); });
    expect(blocks()).toBe(false);
    expect(shift('opening-curtain')).toBeCloseTo(0);
    await advance(OPENING_EXIT.basic.fadeMs + 60);
    expect(part('opening')).toBeNull();
  });
});

describe('where the hops land', () => {
  const screens = [[320, 568], [360, 640], [360, 800], [390, 844], [430, 932], [600, 960], [800, 1280]] as const;
  const at = (t: Track, ms: number) => {
    const x = ms / HOPS_MS;
    const { inputRange, outputRange } = t;
    if (x <= inputRange[0]!) return outputRange[0]!;
    const i = inputRange.findIndex((v) => v >= x);
    if (i < 0) return outputRange.at(-1)!;
    const [from, to] = [inputRange[i - 1]!, inputRange[i]!];
    return outputRange[i - 1]! + (outputRange[i]! - outputRange[i - 1]!) * ((x - from) / (to - from));
  };

  it.each(screens)('%i x %i', (width, height) => {
    const layout = hopsLayout(width);
    const tracks = hopsTracks(width, height);
    LANDINGS.forEach(({ vehicle, fromMs, toMs }, i) => {
      const drawn = layout.vehicles[vehicle];
      for (const ms of [fromMs, (fromMs + toMs) / 2, toMs]) {
        // Under the pin, and still while it rests on it.
        const centre = drawn.x + at(tracks.row, ms);
        expect(Math.abs(centre), `${vehicle} at ${ms}`).toBeLessThanOrEqual(15);
        // The tip of the pin on the seat or the roof.
        const tip = at(tracks.pinY, ms) + (layout.pinHeight * at(tracks.pinScale, ms)) / 2;
        const top = drawn.y - drawn.height / 2;
        expect(tip, `${vehicle} at ${ms}`).toBeCloseTo(top + drawn.height * drawn.seat, 0);
        // No other vehicle on the screen meanwhile.
        for (const other of LANDINGS.filter((_, k) => k !== i)) {
          const its = layout.vehicles[other.vehicle];
          expect(Math.abs(its.x + at(tracks.row, ms)) - its.width / 2, `${other.vehicle} next to ${vehicle}`).toBeGreaterThanOrEqual(width / 2);
        }
      }
    });
    // Before the first hop there is only the pin of the native splash.
    for (const its of Object.values(layout.vehicles)) expect(its.x + at(tracks.row, 0) - its.width / 2).toBeGreaterThanOrEqual(width / 2);
    // The highest hop stays on the screen.
    expect(Math.min(...tracks.pinY.outputRange) - layout.pinHeight * 0.62).toBeGreaterThan(-height / 2);
  });

  it('starts still under the native splash, and is complete for a moment', () => {
    const moments = Object.values(hopsTracks(390, 844)).map(({ inputRange }) => [Math.round(inputRange[0]! * HOPS_MS), Math.round(inputRange.at(-1)! * HOPS_MS)] as const);
    expect(Math.min(...moments.map(([from]) => from))).toBeGreaterThanOrEqual(OPENING_STILL_MS);
    expect(HOPS_MS - Math.max(...moments.map(([, to]) => to))).toBeGreaterThanOrEqual(250);
    expect(OPENING_CAP_MS).toBeGreaterThan(HOPS_MS + 400);
    for (const { inputRange } of Object.values(hopsTracks(390, 844))) {
      for (let i = 1; i < inputRange.length; i++) expect(inputRange[i]!).toBeGreaterThan(inputRange[i - 1]!);
      expect(inputRange.at(-1)!).toBeLessThanOrEqual(1);
    }
  });
});
