import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { measureRoute, pointAlong } from '../routeGeometry';
import { DOUBT_MS } from '../vehicleOnRoute';
import { createVehicleTracker, type TrackedVehicle, type VehicleTracker } from '../vehicleTracker';

const M = 111_195;
const START = { latitude: 23.13, longitude: -82.36 };
const at = (east: number, north = 0): GeoPoint => ({
  latitude: START.latitude + north / M,
  longitude: START.longitude + east / (M * Math.cos((START.latitude * Math.PI) / 180)),
});
const STREET = measureRoute([at(0), at(1000)], 'navigation')!;

let said: TrackedVehicle[];
let frames: number;
let tracker: VehicleTracker;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  // The unit project runs without a browser: a frame every 16 ms.
  vi.stubGlobal('requestAnimationFrame', (step: () => void) => setTimeout(step, 16));
  vi.stubGlobal('cancelAnimationFrame', (id: ReturnType<typeof setTimeout>) => clearTimeout(id));
  said = [];
  frames = 0;
  tracker = createVehicleTracker((next) => said.push(next));
  tracker.subscribe(() => { frames += 1; });
});
afterEach(() => {
  tracker.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTime(ms);
const eastOf = () => haversineDistance(START, tracker.frame()!.coordinate);

describe('the vehicle on the map', () => {
  it('is where the first fix says at once, then glides in the time between two fixes', () => {
    tracker.update(at(100), 90, STREET);
    expect(eastOf()).toBeCloseTo(100, 0);
    pass(600);
    tracker.update(at(106), 90, STREET);
    pass(300);
    expect(eastOf()).toBeCloseTo(103, 0);
    pass(300);
    expect(eastOf()).toBeCloseTo(106, 0);
    expect(said.at(-1)!.glideMs).toBe(600);
  });

  it('draws about 30 frames a second, and none when it is still', () => {
    tracker.update(at(100), 90, STREET);
    pass(1000);
    tracker.update(at(110), 90, STREET);
    frames = 0;
    pass(1000);
    expect(frames).toBeGreaterThan(20);
    expect(frames).toBeLessThanOrEqual(33);
    pass(50); // The last frame can fall just after.
    frames = 0;
    pass(10_000);
    expect(frames).toBe(0);
  });

  it('says how much of a route was driven, also of one that was just replaced', () => {
    tracker.update(at(400), 90, STREET);
    expect(tracker.drivenM(STREET)).toBeCloseTo(400, 0);
    const other = measureRoute([at(400), at(400, 500)], 'navigation')!;
    tracker.update(at(400), 90, other);
    pass(1000);
    expect(tracker.drivenM(other)).toBeLessThan(1);
    expect(tracker.drivenM(STREET)).toBeCloseTo(400, 0);
  });

  it('does not run after a fix far away until time or another fix agrees', () => {
    tracker.update(at(100), 90, STREET);
    pass(1000);
    tracker.update(at(100, 900), 0, STREET);
    pass(DOUBT_MS - 1);
    expect(eastOf()).toBeCloseTo(100, 0);
    pass(1001);
    expect(haversineDistance(tracker.frame()!.coordinate, at(100, 900))).toBeLessThan(1);
  });

  it('a clock set back in the middle of a glide does not freeze it', () => {
    tracker.update(at(100), 90, STREET);
    pass(1000);
    tracker.update(at(110), 90, STREET);
    pass(200);
    vi.setSystemTime(Date.now() - 3_600_000);
    pass(100);
    expect(eastOf()).toBeCloseTo(110, 0);
    tracker.update(at(118), 90, STREET);
    pass(1000);
    expect(eastOf()).toBeCloseTo(118, 0);
  });

  it('goes with the position: without it there is no vehicle, no frames and no timers', () => {
    tracker.update(at(100), 90, STREET);
    pass(1000);
    tracker.update(at(110), 90, STREET);
    tracker.update(null, null, STREET);
    expect(tracker.frame()).toBeNull();
    expect(said.at(-1)!.vehicle).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stops with the map', () => {
    tracker.update(at(100), 90, STREET);
    pass(1000);
    tracker.update(at(110), 90, STREET);
    tracker.update(at(110, 800), 90, STREET);
    tracker.stop();
    expect(vi.getTimerCount()).toBe(0);
    expect(pointAlong(STREET, 0)).toEqual(STREET.points[0]);
  });
});
