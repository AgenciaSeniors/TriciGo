// useTripProgress turns the driver's position into the trip bar and the share
// of the drawn route the map paints as travelled (TG-71).
//
// Review of #1390, R1: reopening a trip before any route answered, the guess on
// the straight line to the dropoff said 90 % with the driver still at the
// pickup (the stop far off that line did not count), and the bar kept that 90 %
// for the rest of the trip because it never goes back. R2: the map painted the
// trip's share of a route that starts at the driver, so the part ahead looked
// travelled.
//
// Third review of #1390, R1: a route fetched before a stop was added, winding
// enough to pass for the right one, said 51 % at the pickup, and the bar kept
// it after the right route answered. A measure does not outlive its route.
import { beforeEach, describe, expect, it } from 'vitest';
import { act, useSyncExternalStore } from 'react';
import { renderScreen } from '@tricigo/screen-test/dom';
import { polylineLengthM, type GeoPoint } from '@tricigo/utils';
import { useTripProgress } from '../useTripProgress';

// Each test renders a probe in jsdom; under a busy machine the first render
// alone can pass the default 5 s, as the screen tests' 15 s allows for.

// The pickup, a stop ~2 km north-east, and a dropoff ~320 m east of the
// pickup: the straight line to the dropoff misses almost the whole trip.
const LAT = 23.1357;
const LNG = -82.3597;
const PICKUP: GeoPoint = { latitude: LAT, longitude: LNG };
const STOP: GeoPoint = { latitude: LAT + 0.0135, longitude: LNG + 0.0135 };
const DROPOFF: GeoPoint = { latitude: LAT, longitude: LNG + 0.00315 };
const PLANNED: GeoPoint[] = [PICKUP, STOP, DROPOFF];
const PLANNED_M = polylineLengthM(PLANNED);
const along = (a: GeoPoint, b: GeoPoint, t: number): GeoPoint => ({
  latitude: a.latitude + (b.latitude - a.latitude) * t,
  longitude: a.longitude + (b.longitude - a.longitude) * t,
});
/** The share of the planned trip behind a point on it, in percent. */
const percentAt = (behindM: number) => (behindM / PLANNED_M) * 100;
const LEG1_M = polylineLengthM([PICKUP, STOP]);
const LEG2_M = polylineLengthM([STOP, DROPOFF]);

type Inputs = Parameters<typeof useTripProgress>[0] & { pendingStops?: GeoPoint[] | null };

const store = {
  inputs: null as unknown as Inputs,
  listeners: new Set<() => void>(),
};
let latest: ReturnType<typeof useTripProgress>;

function Probe() {
  const inputs = useSyncExternalStore(
    (l) => {
      store.listeners.add(l);
      return () => store.listeners.delete(l);
    },
    () => store.inputs,
  );
  latest = useTripProgress(inputs);
  return null;
}

async function set(partial: Partial<Inputs>) {
  await act(async () => {
    store.inputs = { ...store.inputs, ...partial };
    store.listeners.forEach((l) => l());
  });
}

beforeEach(() => {
  store.listeners.clear();
  store.inputs = {
    driverLocation: PICKUP,
    routeCoordinates: null,
    totalDistanceM: PLANNED_M,
    etaMinutes: 12,
    rideStatus: 'in_progress',
    dropoffLocation: DROPOFF,
    pendingStops: [],
  };
});

describe('a guess on the straight line before any route answered (review R1)', () => {
  it('does not lock the bar: once the route answers, the driver at the pickup is at about 0 %', async () => {
    // The reviewer's case: the stops had not loaded either, so the guess
    // measured the straight line to the dropoff alone.
    await renderScreen(Probe);
    expect(latest.progressPercent).toBeGreaterThan(80);

    // The route through the stop answers. The driver has not moved.
    await set({ routeCoordinates: PLANNED });
    expect(latest.progressPercent).toBeLessThan(1);
    expect(latest.distanceRemainingKm).toBe((PLANNED_M / 1000).toFixed(1));

    // And the bar follows the driver from there.
    await set({ driverLocation: along(PICKUP, STOP, 0.5) });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M / 2), 0);
    await set({ driverLocation: STOP });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M), 0);
    await set({ driverLocation: along(STOP, DROPOFF, 0.5) });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M + LEG2_M / 2), 0);
  }, 15_000);

  it('measures the guess through the stops still pending', async () => {
    store.inputs = { ...store.inputs, pendingStops: [STOP] };
    await renderScreen(Probe);
    expect(latest.progressPercent).toBeLessThan(1);
    // The distance left goes through the stop, at the road factor.
    expect(latest.distanceRemainingM).toBeGreaterThan(PLANNED_M);
  }, 15_000);

  it('holds nothing: without a route the bar follows the position, both ways', async () => {
    store.inputs = { ...store.inputs, pendingStops: [STOP], totalDistanceM: PLANNED_M * 1.3 };
    await renderScreen(Probe);
    // One bad position next to the stop, then the real one.
    await set({ driverLocation: STOP });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M), 0);
    await set({ driverLocation: along(PICKUP, STOP, 0.1) });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M * 0.1), 0);
  }, 15_000);
});

describe('the bar on a route', () => {
  it('never goes back with GPS noise while the driver follows one route', async () => {
    store.inputs = { ...store.inputs, routeCoordinates: PLANNED, routeStops: [STOP], pendingStops: [STOP] };
    await renderScreen(Probe);
    await set({ driverLocation: along(PICKUP, STOP, 0.5) });
    const half = latest.progressPercent;
    expect(half).toBeCloseTo(percentAt(LEG1_M / 2), 0);
    await set({ driverLocation: along(PICKUP, STOP, 0.48) });
    expect(latest.progressPercent).toBe(half);
  }, 15_000);

  it('one bad position far ahead on the same route is gone with the next one', async () => {
    // A fix next to the last leg while the driver starts the first one.
    store.inputs = { ...store.inputs, routeCoordinates: PLANNED, routeStops: [], pendingStops: [] };
    await renderScreen(Probe);
    await set({ driverLocation: along(PICKUP, STOP, 0.2) });
    const real = latest;
    await set({ driverLocation: along(STOP, DROPOFF, 0.6) });
    expect(latest.progressPercent).toBeGreaterThan(70);
    await set({ driverLocation: along(PICKUP, STOP, 0.21) });
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M * 0.21), 0);
    expect(latest.routeTravelledFraction).toBeCloseTo(real.routeTravelledFraction!, 1);
  }, 15_000);

  it('on a detour says what the new route says, like the distance left', async () => {
    store.inputs = { ...store.inputs, routeCoordinates: PLANNED, routeStops: [STOP], pendingStops: [STOP] };
    await renderScreen(Probe);
    await set({ driverLocation: along(PICKUP, STOP, 0.9) });
    const before = latest;

    // The driver drives away from the stop; the route is fetched from there.
    const away: GeoPoint = { latitude: STOP.latitude + 0.005, longitude: STOP.longitude };
    const detour = [away, STOP, DROPOFF];
    await set({ driverLocation: away, routeCoordinates: detour });
    const left = polylineLengthM(detour);
    expect(latest.distanceRemainingM).toBeCloseTo(left, 0);
    expect(latest.distanceRemainingM!).toBeGreaterThan(before.distanceRemainingM!);
    expect(latest.progressPercent).toBeCloseTo((1 - left / PLANNED_M) * 100, 0);
    expect(latest.progressPercent).toBeLessThan(before.progressPercent);
  }, 15_000);

  it('measures again when the trip changes: a stop added makes it longer', async () => {
    const direct = [PICKUP, DROPOFF];
    store.inputs = {
      ...store.inputs,
      routeCoordinates: direct,
      totalDistanceM: polylineLengthM(direct),
      driverLocation: along(PICKUP, DROPOFF, 0.8),
    };
    await renderScreen(Probe);
    expect(latest.progressPercent).toBeCloseTo(80, 0);

    // The rider adds the stop: the trip and the route now go through it.
    const driver = along(PICKUP, DROPOFF, 0.8);
    await set({
      pendingStops: [STOP],
      totalDistanceM: polylineLengthM([PICKUP, STOP, DROPOFF]),
      routeCoordinates: [driver, STOP, DROPOFF],
    });
    const left = polylineLengthM([driver, STOP, DROPOFF]);
    const total = polylineLengthM([PICKUP, STOP, DROPOFF]);
    expect(latest.progressPercent).toBeCloseTo(Math.max(0, (1 - left / total) * 100), 0);
    expect(latest.progressPercent).toBeLessThan(80);
  }, 15_000);
});

describe('a new planned length on the same route', () => {
  it('is another trip: the bar is measured again, up or down', async () => {
    // The length was the one of a trip with a stop that is no longer there.
    const route = [PICKUP, STOP];
    store.inputs = { ...store.inputs, routeCoordinates: route, routeStops: [], dropoffLocation: STOP, totalDistanceM: LEG1_M * 2 };
    await renderScreen(Probe);
    expect(latest.progressPercent).toBeCloseTo(50, 0);
    await set({ totalDistanceM: LEG1_M });
    expect(latest.progressPercent).toBeLessThan(1);
    await set({ totalDistanceM: LEG1_M * 4 });
    expect(latest.progressPercent).toBeCloseTo(75, 0);
  }, 15_000);
});

// The reviewer's trip: the route without the stop winds north, the right one
// winds south through the stop, and both are longer than the straight line.
describe('a route does not leave its mark on the bar after it is gone (third review, R1)', () => {
  const A: GeoPoint = { latitude: 23.1357, longitude: -82.3597 };
  const B: GeoPoint = { latitude: 23.1357, longitude: -82.3397 };
  const ADDED: GeoPoint = { latitude: 23.1267, longitude: -82.3497 };
  const OLD = [A, { latitude: 23.1507, longitude: -82.3497 }, B];
  const SOUTH: GeoPoint = { latitude: 23.1057, longitude: -82.3697 };
  const RIGHT = [A, SOUTH, ADDED, B];
  const RIGHT_M = polylineLengthM(RIGHT);

  beforeEach(() => {
    store.inputs = {
      ...store.inputs,
      driverLocation: A,
      dropoffLocation: B,
      totalDistanceM: RIGHT_M,
      pendingStops: [ADDED],
    };
  });

  it('the driver at the pickup is at 0 % once the right route answers', async () => {
    // The reviewer's probe: nobody said which stops the old route was for.
    store.inputs = { ...store.inputs, routeCoordinates: OLD };
    await renderScreen(Probe);
    expect(latest.progressPercent).toBeCloseTo(51.2, 0);

    await set({ routeCoordinates: RIGHT });
    expect(latest.progressPercent).toBeLessThan(1);
    expect(latest.distanceRemainingM).toBeCloseTo(RIGHT_M, 0);
  }, 15_000);

  it('a route asked for without the stop is not measured on, however long it is', async () => {
    store.inputs = { ...store.inputs, routeCoordinates: OLD, routeStops: [] };
    await renderScreen(Probe);
    // What is left goes through the stop, not along the old route.
    const guessM = polylineLengthM([A, ADDED, B]) * 1.3;
    expect(latest.distanceRemainingM).toBeCloseTo(guessM, 0);

    await set({ routeCoordinates: RIGHT, routeStops: [ADDED] });
    expect(latest.progressPercent).toBeLessThan(1);
  }, 15_000);

  it('a driver far off the old route does not keep what it said there', async () => {
    // Back after a gap: the nearest point of the old route is near its end.
    store.inputs = { ...store.inputs, pendingStops: [], totalDistanceM: polylineLengthM(OLD), routeCoordinates: OLD, routeStops: [] };
    await renderScreen(Probe);
    const off: GeoPoint = { latitude: 23.1257, longitude: -82.3367 };
    await set({ driverLocation: off });
    expect(latest.progressPercent).toBeGreaterThan(95);

    const back = [off, { latitude: 23.1257, longitude: -82.3597 }, B];
    await set({ routeCoordinates: back });
    expect(latest.progressPercent).toBeCloseTo(Math.max(0, 1 - polylineLengthM(back) / polylineLengthM(OLD)) * 100, 0);
    expect(latest.progressPercent).toBeLessThan(20);
  }, 15_000);
});

describe('what the map paints as travelled (review R2)', () => {
  it('paints nothing of a route fetched at the driver, though the trip is under way', async () => {
    const driver = STOP;
    store.inputs = { ...store.inputs, driverLocation: driver, routeCoordinates: [driver, DROPOFF], pendingStops: [] };
    await renderScreen(Probe);
    // The trip bar says what the driver covered of the trip…
    expect(latest.progressPercent).toBeCloseTo(percentAt(LEG1_M), 0);
    // …but on the drawn line, all of it is still ahead.
    expect(latest.routeTravelledFraction).toBeCloseTo(0, 2);
  }, 15_000);

  it('paints what the driver covered of the drawn route since it was fetched', async () => {
    const route = [STOP, DROPOFF];
    store.inputs = { ...store.inputs, driverLocation: STOP, routeCoordinates: route, pendingStops: [] };
    await renderScreen(Probe);
    await set({ driverLocation: along(STOP, DROPOFF, 0.4) });
    expect(latest.routeTravelledFraction).toBeCloseTo(0.4, 2);
    // GPS noise back along the same line does not un-paint it.
    await set({ driverLocation: along(STOP, DROPOFF, 0.35) });
    expect(latest.routeTravelledFraction).toBeCloseTo(0.4, 2);
  }, 15_000);

  it('paints the whole line at the destination and nothing without a line', async () => {
    await renderScreen(Probe);
    expect(latest.routeTravelledFraction).toBeNull();
    await set({ routeCoordinates: PLANNED, rideStatus: 'arrived_at_destination' });
    expect(latest.routeTravelledFraction).toBe(1);
    expect(latest.progressPercent).toBe(100);
  }, 15_000);
});

// TG-87: the Directions distance includes the stop even if no polyline loaded.
describe('distance from Directions', { timeout: 30_000 }, () => {
  it('keeps the routed 5.5 km instead of a direct position guess', async () => {
    store.inputs = { ...store.inputs, totalDistanceM: 5500, pendingStops: [STOP], routedDistanceRemainingM: 5500 };
    await renderScreen(Probe);
    expect(latest.distanceRemainingKm).toBe('5.5');
    expect(latest.progressPercent).toBe(0);
    expect(latest.routeTravelledFraction).toBeNull();

    await set({ routedDistanceRemainingM: 2750 });
    expect(latest.distanceRemainingKm).toBe('2.8');
    expect(latest.progressPercent).toBe(50);
    await set({ rideStatus: 'arrived_at_destination' });
    expect(latest.distanceRemainingKm).toBe('0.0');
    expect(latest.progressPercent).toBe(100);
  });
});
