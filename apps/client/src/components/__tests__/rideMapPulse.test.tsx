// ============================================================
// RideMapView (rider): how much work the map does while it shows the driver.
//
// The halo under the vehicle used to be an Animated loop copied into React state on every
// animation frame, so the whole map rendered 60 times a second, and each position of the
// driver (one a second) restarted the loop. Now Mapbox grows and shrinks it with its own
// transitions: the app says "wide" and "narrow", and the map around it does not render.
//
// The map is the stand-in of src/screens/__tests__/mapStandIn; every render of it hands the
// camera its props once, which is what this counts.
// ============================================================

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from 'react-native';
import { renderScreen } from '@tricigo/screen-test/dom';
import { finishStyle, mapStandIn, reduceMotion, resetMapStandIn, shapeOf, styleOf } from '@/screens/__tests__/mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('@/screens/__tests__/mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { RideMapView } from '../RideMapView';

const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };

let moveDriver: (lat: number) => void = () => {};

function MapProbe() {
  const [lat, setLat] = useState(23.1352);
  moveDriver = setLat;
  return createElement(RideMapView, {
    driverLocation: { latitude: lat, longitude: -82.3597 }, dropoffLocation: HOTEL_NACIONAL, rideStatus: 'in_progress', vehicleType: 'auto',
  });
}

const run = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mapRenders = () => mapStandIn.cameras.length;

/** Every radius the halo is asked for in this time. */
async function radii(ms: number): Promise<number[]> {
  const seen: number[] = [];
  for (let i = 0; i < ms / 50; i++) {
    await run(50);
    const now = styleOf('driver-pulse-circle').circleRadius as number;
    if (seen.at(-1) !== now) seen.push(now);
  }
  return seen;
}

beforeEach(() => {
  resetMapStandIn();
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('rider map pulse', () => {
  it('breathes with two changes per breath, drawn by Mapbox, and the map does not render', async () => {
    await renderScreen(MapProbe);
    await finishStyle();
    await run(500);
    const before = mapRenders();
    const seen = await radii(12_000);
    // Three breaths in twelve seconds: wide and narrow, nothing in between.
    expect(new Set(seen).size).toBe(2);
    expect(seen.length).toBeGreaterThanOrEqual(5);
    expect(seen.length).toBeLessThanOrEqual(8);
    expect((styleOf('driver-pulse-circle').circleRadiusTransition as { duration: number }).duration).toBeGreaterThan(1000);
    expect(mapRenders()).toBe(before);
  });

  it('a vehicle that moves draws itself again, not the map around it', async () => {
    await renderScreen(MapProbe);
    await finishStyle();
    await run(5000);
    const before = mapRenders();
    const frames = new Set<string>();
    await act(async () => moveDriver(23.1356));
    for (let i = 0; i < 60; i++) {
      await run(50);
      frames.add(JSON.stringify(shapeOf('driver-marker-src').geometry!.coordinates));
    }
    expect(frames.size).toBeGreaterThan(20);
    // One render for the position itself; the glide adds none.
    expect(mapRenders() - before).toBeLessThanOrEqual(2);
  });

  it('a new driver position does not restart the breath', async () => {
    await renderScreen(MapProbe);
    await finishStyle();
    const still = await radii(12_000);
    const moving: number[] = [];
    for (let i = 1; i <= 12; i++) {
      await act(async () => moveDriver(23.1352 + i * 0.0001));
      for (const radius of await radii(1000)) if (moving.at(-1) !== radius) moving.push(radius);
    }
    expect(Math.abs(moving.length - still.length)).toBeLessThanOrEqual(1);
  });

  it('is still with "reduce motion", and the vehicle is in its new place at once', async () => {
    reduceMotion(true);
    await renderScreen(MapProbe);
    await finishStyle();
    expect(await radii(9000)).toHaveLength(1);
    await act(async () => moveDriver(23.1356));
    expect((shapeOf('driver-marker-src').geometry!.coordinates as number[])[1]).toBe(23.1356);
  });

  it('rests in the background', async () => {
    await renderScreen(MapProbe);
    await finishStyle();
    await run(5000);
    vi.spyOn(AppState, 'currentState', 'get').mockReturnValue('background');
    await run(2000);
    expect(await radii(9000)).toHaveLength(1);
  });

  it('leaves no timer after the map unmounts', async () => {
    const screen = await renderScreen(MapProbe);
    await finishStyle();
    await run(100);
    await act(async () => moveDriver(23.1356));
    await screen.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
