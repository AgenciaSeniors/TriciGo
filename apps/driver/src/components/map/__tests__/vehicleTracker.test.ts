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

  const U = measureRoute([at(0), at(0, 1000), at(100, 1000), at(100)], 'navigation')!;

  it('after ten minutes without a position is where the driver is, and so are the route and the camera', () => {
    tracker.update(at(0), 0, U);
    pass(600_000);
    frames = 0;
    tracker.update(at(100), 180, U);
    expect(haversineDistance(tracker.frame()!.coordinate, at(100))).toBeLessThan(1);
    expect(tracker.drivenM(U)).toBeCloseTo(2100, 0);
    expect(said.at(-1)!.glideMs, 'the camera does not travel either').toBe(0);
    pass(2000);
    expect(frames).toBe(1);
  });

  // Found by the cross-review of #2052: the two arms were 100 m apart in the test above, further than
  // the width of a route, so what had been driven never had to give way.
  it.each([
    ['with the GPS on', false],
    ['with the GPS lost', true],
  ])('after a long silence is on the arm of a narrow U where the driver is, %s', (_name, lost) => {
    const narrow = measureRoute([at(0), at(0, 1000), at(20, 1000), at(20)], 'navigation')!;
    tracker.update(at(0, 100), 0, narrow);
    if (lost) tracker.update(null, null, narrow);
    pass(600_000);
    tracker.update(at(20, 100), 180, narrow);
    expect(tracker.drivenM(narrow)).toBeCloseTo(1920, 0);
    expect(haversineDistance(tracker.frame()!.coordinate, at(20, 100))).toBeLessThan(1);
    expect(said.at(-1)!.vehicle!.heading).toBeCloseTo(180, 0);
    expect(said.at(-1)!.glideMs, 'the camera goes there too').toBe(0);
  });

  it('near the end of a U glides on where it was when the line of the whole ride comes back', () => {
    const corners = [at(0), at(0, 1000), at(20, 1000), at(20)];
    const last = measureRoute([at(20, 300), at(20)], 'navigation')!;
    for (const y of [75, 63, 51]) { tracker.update(at(20, y), 180, last); pass(1000); }
    const whole = measureRoute(corners, 'navigation')!;
    tracker.update(at(20, 51), 180, whole);
    pass(16);
    // The street already driven does not come back, not for one frame, and the vehicle does not leave its arm.
    let shown = tracker.drivenM(whole);
    expect(shown).toBeCloseTo(1969, 0);
    tracker.update(at(20, 40), 180, whole);
    expect(said.at(-1)!.glideMs, 'it glides').toBeGreaterThan(0);
    for (let ms = 0; ms < 1000; ms += 16) {
      pass(16);
      expect(tracker.drivenM(whole)).toBeGreaterThanOrEqual(shown - 0.01);
      shown = tracker.drivenM(whole);
      const { coordinate } = tracker.frame()!;
      expect(haversineDistance(coordinate, { ...coordinate, longitude: at(20).longitude })).toBeLessThan(0.5);
    }
    expect(shown).toBeCloseTo(1980, 0);
  });

  it('a short wait does not send it to the other arm: there was no time to go round', () => {
    const narrow = measureRoute([at(0), at(0, 1000), at(20, 1000), at(20)], 'navigation')!;
    tracker.update(at(0, 100), 0, narrow);
    pass(15_000);
    // The GPS wanders 11 m towards the other arm, 9 m from it.
    tracker.update(at(11, 104), null, narrow);
    expect(tracker.drivenM(narrow)).toBeLessThan(110);
  });

  it('a driver who waited at a light on a street the route takes twice is still on the way out', () => {
    const back = measureRoute([at(0), at(1000), at(0)], 'navigation')!;
    tracker.update(at(500), 90, back);
    pass(120_000);
    tracker.update(at(506), null, back);
    pass(1000);
    expect(tracker.drivenM(back)).toBeCloseTo(506, 0);
  });

  it('a driver who waited at a light glides away from it', () => {
    tracker.update(at(100), 90, STREET);
    pass(90_000);
    tracker.update(at(108), 90, STREET);
    pass(500);
    expect(eastOf()).toBeCloseTo(104, 0);
    expect(said.at(-1)!.glideMs).toBe(1000);
  });

  it('remembers the driver while the GPS is lost: which pass of a street they are on, and where they were', () => {
    // Out and back over the same street, on the way back.
    const back = measureRoute([at(0), at(1000), at(0)], 'navigation')!;
    for (const east of [900, 960, 995]) { tracker.update(at(east), 90, back); pass(1000); }
    for (const east of [960, 900]) { tracker.update(at(east), 270, back); pass(1000); }
    expect(tracker.drivenM(back)).toBeCloseTo(1100, 0);
    tracker.update(null, null, back);
    expect(said.at(-1)).toMatchObject({ vehicle: null, last: { drivenM: expect.closeTo(1100, 0) } });
    pass(2000);
    tracker.update(at(870), 270, back);
    expect(tracker.drivenM(back)).toBeCloseTo(1130, 0);
    expect(said.at(-1)!.glideMs, 'close by: the camera eases there').toBeGreaterThan(0);
    tracker.update(null, null, back);
    pass(60_000);
    tracker.update(at(300), 270, back);
    expect(tracker.drivenM(back)).toBeCloseTo(1700, 0);
    expect(said.at(-1)!.glideMs).toBe(0);
  });

  it('a parked driver whose GPS blinks goes on the way they were going', () => {
    const south = measureRoute([at(0), at(0, -1000)], 'navigation')!;
    for (const metres of [100, 110, 120]) { tracker.update(at(0, -metres), null, south); pass(1000); }
    tracker.update(null, null, south);
    tracker.update(at(0, -120), null, south);
    expect(said.at(-1)!.vehicle).toMatchObject({ direction: 1, heading: expect.closeTo(180, 0) });
    pass(1000);
    tracker.update(at(0, -150), null, south);
    pass(1000);
    expect(tracker.drivenM(south)).toBeCloseTo(150, 0);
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
