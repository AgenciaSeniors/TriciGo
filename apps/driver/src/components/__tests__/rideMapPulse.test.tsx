// ============================================================
// RideMapView (driver): how often the map re-renders while it shows the driver.
//
// The halo under the vehicle is an Animated loop copied into React state, so a Mapbox
// CircleLayer can read it. The copy ran on every animation frame: the whole map re-rendered
// about 60 times a second, and Sentry TRICIGO-MOBILE-1C recorded the driver app dying with
// "Maximum update depth exceeded" raised inside one of those listeners. Each new GPS fix also
// restarted the loop.
//
// The map runs over the stand-in of @rnmapbox/maps; the pulse, its state and its listeners are
// the real ones. react-native-web's Animated ends a timing at once instead of stepping it, so
// the test plays the native driver's part: it calls every listener the map installed once per
// frame, 60 times a second, with a new value, the way onAnimatedValueUpdate does on the phone.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { Profiler, act, useState } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { AccessibilityInfo, Animated } from 'react-native';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import { RideMapView } from '../RideMapView';

vi.hoisted(() => { process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test'; });
vi.mock('@/lib/nativeMapbox', async () => ({
  loadNativeMapbox: (await import('@/screens/__tests__/support/fakeMapbox')).loadFakeMapbox,
}));
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: () => {} }) }));

let commits = 0;
let moveDriver: (lat: number) => void = () => {};

function MapProbe() {
  const [lat, setLat] = useState(23.1352);
  moveDriver = (next) => setLat(next);
  return (
    <Profiler id="map" onRender={() => { commits += 1; }}>
      <RideMapView driverLocation={{ latitude: lat, longitude: -82.3597 }} vehicleType="moto" />
    </Profiler>
  );
}

type Listener = (state: { value: number }) => void;
let listeners: Listener[] = [];
const realAddListener = Animated.Value.prototype.addListener;
const realRemoveListener = Animated.Value.prototype.removeListener;

beforeEach(async () => {
  listeners = [];
  const ids = new Map<string, Listener>();
  vi.spyOn(Animated.Value.prototype, 'addListener').mockImplementation(function (this: Animated.Value, cb: Listener) {
    const id = realAddListener.call(this, cb);
    ids.set(id, cb);
    listeners.push(cb);
    return id;
  });
  vi.spyOn(Animated.Value.prototype, 'removeListener').mockImplementation(function (this: Animated.Value, id: string) {
    const cb = ids.get(id);
    listeners = listeners.filter((l) => l !== cb);
    realRemoveListener.call(this, id);
  });
  // Under react-native-web in jsdom the phone always asks for less motion.
  vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  resetMotionForTests();
  configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null } });
  await act(async () => { startMotion(); });

  // Animated (react-native-web) steps on requestAnimationFrame and reads Date.now().
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
  commits = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** One second of native animation frames, each its own task, as on the phone. */
async function playFrames(seconds: number) {
  for (let frame = 0; frame < 60 * seconds; frame += 1) {
    await act(async () => {
      const value = Math.abs(Math.sin(frame / 20));
      for (const listener of listeners) listener({ value });
      await vi.advanceTimersByTimeAsync(1000 / 60);
    });
  }
}

async function run(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('driver map pulse', () => {
  it('re-renders the map at most about 20 times a second while the pulse runs', async () => {
    await renderScreen(MapProbe);
    await run(15_000); // The first position has landed and the map has said what it had to say.
    expect(listeners.length).toBeGreaterThan(0);
    const before = commits;
    await playFrames(2);
    const perSecond = (commits - before) / 2;
    expect(perSecond).toBeGreaterThan(5); // the pulse still moves
    expect(perSecond).toBeLessThanOrEqual(22);
  });

  it('a new GPS fix does not restart the pulse', async () => {
    const start = vi.spyOn(Animated, 'loop');
    await renderScreen(MapProbe);
    await run(500);
    const loopsAtMount = start.mock.calls.length;
    expect(loopsAtMount).toBeGreaterThan(0);
    for (let i = 1; i <= 5; i += 1) {
      await act(async () => moveDriver(23.1352 + i * 0.0001));
      await run(1000);
    }
    expect(start.mock.calls.length).toBe(loopsAtMount);
  });

  it('leaves no listener and no pending state update after the map unmounts', async () => {
    const screen = await renderScreen(MapProbe);
    await run(100);
    await act(async () => moveDriver(23.1356)); // In the middle of a glide.
    await act(async () => {
      for (const listener of listeners) listener({ value: 0.5 });
    });
    await screen.unmount();
    expect(listeners).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
