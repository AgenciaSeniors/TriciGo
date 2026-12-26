// @vitest-environment jsdom
// ============================================================
// TriciGo driver — the in-app navigation belongs to one leg (TG-78)
//
// On 2026-12-06 (trip a13a8f6c) the banner kept the pickup route during the ride and,
// once the driver reached the destination, rerouted from there back to the pickup
// («Dirígete por Calle 17 · 4.2 km · 13 min»). Two things in this hook made that
// possible, and a third made the voice lie:
//   - a route request answered whenever it arrived: a pickup reroute that answered after
//     the switch to the destination put the pickup route back, and a start that answered
//     after a stop started navigating (plan review P1-1);
//   - what was left was the sum of the steps from the current one on, which did not move
//     while driving a step;
//   - the voice said «Llegaste a tu destino» 50 m before the end and at the end, also at
//     the pickup, before the driver tapped «Llegué» (plan review P1-2).
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint, NavigationRouteResult, NavigationStep } from '@tricigo/utils';

const speak = vi.fn();
vi.mock('expo-speech', () => ({
  speak: (...a: unknown[]) => speak(...a),
  stop: vi.fn(async () => undefined),
}));

type Pending = { to: { lat: number; lng: number }; resolve: (r: NavigationRouteResult | null) => void };
const pending: Pending[] = [];
const fetchNavigationRoute = vi.fn(
  (_from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
    new Promise<NavigationRouteResult | null>((resolve) => pending.push({ to, resolve })),
);

// The package barrel loads native storage; the real geometry, navigation and leg modules
// are what this hook uses.
vi.mock('@tricigo/utils', async () => {
  const geo = await import('../../../../../packages/utils/src/geo');
  const nav = await import('../../../../../packages/utils/src/navigation');
  const leg = await import('../../../../../packages/utils/src/tripLeg');
  return {
    ...geo,
    ...nav,
    ...leg,
  };
});
// TG-89: the hook asks @tricigo/api, which asks for the vehicle's route.
vi.mock('@tricigo/api', () => ({
  fetchVehicleNavigationRoute: (points: { lat: number; lng: number }[]) =>
    fetchNavigationRoute(points[0]!, points.at(-1)!),
}));

import * as Speech from 'expo-speech';
import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';
import { useTripAutoNavigation } from '../useTripAutoNavigation';

// An east–west street at latitude 23.13: 0.001° of longitude is ≈ 102.4 m here.
const LAT = 23.13;
const at = (lng: number): GeoPoint => ({ latitude: LAT, longitude: lng });

function step(partial: Partial<NavigationStep>): NavigationStep {
  return {
    distance_m: 0,
    duration_s: 0,
    name: '',
    maneuver_type: 'turn',
    maneuver_modifier: '',
    maneuver_location: [LAT, -82.38],
    geometry: [],
    ...partial,
  };
}

/** About 410 m from -82.380 to -82.376: depart, a right turn halfway, arrive. */
function eastRoute(): NavigationRouteResult {
  return {
    coordinates: [[LAT, -82.38], [LAT, -82.379], [LAT, -82.378], [LAT, -82.377], [LAT, -82.376]],
    distance_m: 409.6,
    duration_s: 120,
    steps: [
      step({ maneuver_type: 'depart', name: 'Calle A', distance_m: 204.8, duration_s: 60, maneuver_location: [LAT, -82.38] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'right', name: 'Calle B', distance_m: 204.8, duration_s: 60, maneuver_location: [LAT, -82.378] }),
      step({ maneuver_type: 'arrive', maneuver_location: [LAT, -82.376] }),
    ],
  };
}

/** Another street, so a route answered for it is easy to tell apart. */
function northRoute(): NavigationRouteResult {
  return {
    coordinates: [[23.14, -82.38], [23.141, -82.38], [23.142, -82.38]],
    distance_m: 222,
    duration_s: 80,
    steps: [
      step({ maneuver_type: 'depart', name: 'Calle Norte', distance_m: 222, duration_s: 80, maneuver_location: [23.14, -82.38] }),
      step({ maneuver_type: 'arrive', maneuver_location: [23.142, -82.38] }),
    ],
  };
}

/** Out to a turnaround at -82.378 and back to the start along the same street (≈ 409 m). */
function outAndBackRoute(): NavigationRouteResult {
  const coordinates: [number, number][] = [[LAT, -82.38], [LAT, -82.379], [LAT, -82.378], [LAT, -82.379], [LAT, -82.38]];
  return {
    coordinates,
    distance_m: 409.6,
    duration_s: 120,
    steps: [
      step({ maneuver_type: 'depart', name: 'Calle A', distance_m: 204.8, duration_s: 60, maneuver_location: [LAT, -82.38] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'uturn', name: 'Calle A', distance_m: 204.8, duration_s: 60, maneuver_location: [LAT, -82.378] }),
      step({ maneuver_type: 'arrive', maneuver_location: [LAT, -82.38] }),
    ],
  };
}

/**
 * East along Calle A, north, west, then south along Calle D across Calle A at -82.378: a
 * loop that crosses itself (≈ 1950 m).
 */
function loopRoute(): NavigationRouteResult {
  return {
    coordinates: [[LAT, -82.38], [LAT, -82.376], [23.134, -82.376], [23.134, -82.378], [23.126, -82.378]],
    distance_m: 1950,
    duration_s: 600,
    steps: [
      step({ maneuver_type: 'depart', name: 'Calle A', distance_m: 409.6, duration_s: 120, maneuver_location: [LAT, -82.38] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'left', name: 'Calle B', distance_m: 445.3, duration_s: 130, maneuver_location: [LAT, -82.376] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'left', name: 'Calle C', distance_m: 204.8, duration_s: 60, maneuver_location: [23.134, -82.376] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'left', name: 'Calle D', distance_m: 890.6, duration_s: 290, maneuver_location: [23.134, -82.378] }),
      step({ maneuver_type: 'arrive', maneuver_location: [23.126, -82.378] }),
    ],
  };
}
const LOOP_END: GeoPoint = { latitude: 23.126, longitude: -82.378 };

/**
 * From A to the corner B, along to C and back to B with no maneuver at the turnaround:
 * the last two maneuvers are both at B (≈ 512 m).
 */
function backToCornerRoute(): NavigationRouteResult {
  return {
    coordinates: [[LAT, -82.38], [LAT, -82.379], [LAT, -82.378], [LAT, -82.377], [LAT, -82.378], [LAT, -82.379]],
    distance_m: 512,
    duration_s: 150,
    steps: [
      step({ maneuver_type: 'depart', name: 'Calle A', distance_m: 102.4, duration_s: 30, maneuver_location: [LAT, -82.38] }),
      step({ maneuver_type: 'turn', maneuver_modifier: 'straight', name: 'Calle B', distance_m: 409.6, duration_s: 120, maneuver_location: [LAT, -82.379] }),
      step({ maneuver_type: 'arrive', maneuver_location: [LAT, -82.379] }),
    ],
  };
}

const PICKUP = at(-82.376);
const DROPOFF: GeoPoint = { latitude: 23.142, longitude: -82.38 };

let root: Root;
let container: HTMLDivElement;
let latest: UseInAppNavigationReturn;
let position: GeoPoint | null = at(-82.38);

let renders = 0;
function Harness() {
  renders += 1;
  latest = useInAppNavigation(position, true);
  return null;
}

async function render() {
  await act(async () => {
    root.render(createElement(Harness));
  });
}

async function moveTo(p: GeoPoint) {
  position = p;
  await render();
  // Speech is queued behind Speech.stop(); let those promises settle.
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

async function answer(index: number, route: NavigationRouteResult | null) {
  await act(async () => {
    pending[index]!.resolve(route);
    await Promise.resolve();
  });
}

beforeEach(async () => {
  speak.mockClear();
  fetchNavigationRoute.mockClear();
  pending.length = 0;
  position = at(-82.38);
  container = document.createElement('div');
  root = createRoot(container);
  await render();
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('a route answer changes the navigation only while it is the latest request', () => {
  it('drops a pickup reroute that answers after the switch to the destination', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());
    expect(latest.isNavigating).toBe(true);
    expect(latest.leg).toBe('pickup');

    // 60 m off the route: the hook asks for a new pickup route and it does not answer yet.
    await moveTo({ latitude: 23.1305, longitude: -82.379 });
    expect(pending).toHaveLength(2);
    expect(pending[1]!.to).toEqual({ lat: PICKUP.latitude, lng: PICKUP.longitude });

    // The ride moves on: the pickup navigation stops and the destination's starts.
    await act(async () => { latest.stopNavigation(); });
    await act(async () => { void latest.startNavigation(DROPOFF, [], { leg: 'dropoff' }); });
    await answer(2, northRoute());
    expect(latest.destination).toEqual(DROPOFF);

    // The old pickup reroute answers last.
    await answer(1, eastRoute());

    expect(latest.isNavigating).toBe(true);
    expect(latest.destination).toEqual(DROPOFF);
    expect(latest.leg).toBe('dropoff');
    expect(latest.routeCoordinates).toEqual(northRoute().coordinates);
    expect(latest.currentStep?.name).toBe('Calle Norte');
    expect(latest.isRerouting).toBe(false);
  });

  it('a reroute that ends without a route (the request ran out of time) lets the next one be asked for', async () => {
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());

    await moveTo({ latitude: 23.1305, longitude: -82.379 });
    expect(pending).toHaveLength(2);
    expect(latest.isRerouting).toBe(true);

    // fetchNavigationRoute gives up at its limit and answers null.
    await answer(1, null);
    expect(latest.isRerouting).toBe(false);

    now += 5_000;
    await moveTo({ latitude: 23.1306, longitude: -82.3789 });
    expect(pending).toHaveLength(3);
    clock.mockRestore();
  });

  it('does not start when the route answers after a stop', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    expect(latest.isLoading).toBe(true);
    await act(async () => { latest.stopNavigation(); });
    expect(latest.isLoading).toBe(false);

    await answer(0, eastRoute());

    expect(latest.isNavigating).toBe(false);
    expect(latest.destination).toBeNull();
    expect(latest.routeCoordinates).toEqual([]);
    expect(latest.isLoading).toBe(false);
  });
});

describe('speech queued for a navigation that has ended is not said', () => {
  it('a route that answers and is stopped at once (the ride moved on) does not say its first instruction', async () => {
    // The depart announcement waits behind Speech.stop(); hold that stop until after the
    // navigation is stopped, as when the late pickup route lands during the ride and the
    // trip screen stops it in the same render.
    let release!: () => void;
    const stopped = new Promise<void>((resolve) => { release = resolve; });
    vi.mocked(Speech.stop).mockImplementationOnce(() => stopped);

    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());
    expect(latest.isNavigating).toBe(true);
    await act(async () => { latest.stopNavigation(); });
    await act(async () => { release(); await Promise.resolve(); await Promise.resolve(); });

    expect(speak).not.toHaveBeenCalled();
  });
});

describe('what is left is measured along the route, live', () => {
  it('moves while driving a step, and the next maneuver is what is left of it', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());
    const start = latest.remainingDistance_m;
    expect(start).toBeGreaterThan(405);

    // A quarter of the way, still on the first step.
    await moveTo(at(-82.379));
    expect(latest.currentStep?.maneuver_type).toBe('depart');
    expect(latest.remainingDistance_m).toBeGreaterThan(start * 0.74);
    expect(latest.remainingDistance_m).toBeLessThan(start * 0.76);
    expect(latest.remainingDuration_s).toBeGreaterThan(120 * 0.74);
    expect(latest.remainingDuration_s).toBeLessThan(120 * 0.76);
    // The right turn is at the middle: about 102 m ahead.
    expect(latest.nextManeuverDistance_m).toBeGreaterThan(95);
    expect(latest.nextManeuverDistance_m).toBeLessThan(110);
    expect(latest.progress?.distanceM).toBe(latest.remainingDistance_m);
  });
});

describe('a route that comes back the same way (TG-78 cross-review)', () => {
  it('follows the way back: no arrival at the turnaround, what is left shrinks to the end', async () => {
    await act(async () => { void latest.startNavigation(at(-82.38), [], { leg: 'pickup' }); });
    await answer(0, outAndBackRoute());

    for (const lng of [-82.3795, -82.379, -82.3785, -82.37815, -82.378]) await moveTo(at(lng));
    // At the turnaround: still navigating, nothing about arriving said yet.
    expect(latest.isNavigating).toBe(true);
    expect(speak.mock.calls.map((c) => String(c[0])).some((t) => /llegando/.test(t))).toBe(false);

    await moveTo(at(-82.3785));
    await moveTo(at(-82.379));
    // A quarter of the route is left, not three quarters (the way out).
    expect(latest.remainingDistance_m).toBeGreaterThan(90);
    expect(latest.remainingDistance_m).toBeLessThan(115);

    for (const lng of [-82.3795, -82.37985, -82.37995]) await moveTo(at(lng));
    expect(latest.isNavigating).toBe(false);
    expect(speak.mock.calls.map((c) => String(c[0])).some((t) => /Estás llegando al punto de recogida/.test(t))).toBe(true);
  });
});

describe('the last two maneuvers at the same corner (TG-78 cross-review round 2)', () => {
  it('the first pass by the corner is not the arrival; the loop is measured and the end is the way back', async () => {
    await act(async () => { void latest.startNavigation(at(-82.379), [], { leg: 'dropoff' }); });
    await answer(0, backToCornerRoute());

    for (const lng of [-82.3795, -82.379, -82.3785]) await moveTo(at(lng));
    // Past the corner the first time: still navigating, the loop is left.
    expect(latest.isNavigating).toBe(true);
    expect(latest.currentStep?.name).toBe('Calle B');
    expect(latest.remainingDistance_m).toBeGreaterThan(340);
    expect(latest.remainingDistance_m).toBeLessThan(380);

    for (const lng of [-82.378, -82.3775, -82.377]) await moveTo(at(lng));
    // At the turnaround, half the loop is left.
    expect(latest.remainingDistance_m).toBeGreaterThan(190);
    expect(latest.remainingDistance_m).toBeLessThan(220);

    // On the way back the same street is measured on the way back, not on the way out.
    await moveTo(at(-82.3775));
    expect(latest.remainingDistance_m).toBeGreaterThan(140);
    expect(latest.remainingDistance_m).toBeLessThan(170);
    await moveTo(at(-82.3785));
    expect(latest.remainingDistance_m).toBeLessThan(60);
    expect(latest.isNavigating).toBe(true);

    for (const lng of [-82.3788, -82.37895]) await moveTo(at(lng));
    expect(latest.isNavigating).toBe(false);
    expect(speak.mock.calls.map((c) => String(c[0])).some((t) => /Estás llegando al destino/.test(t))).toBe(true);
    expect(fetchNavigationRoute).toHaveBeenCalledTimes(1);
  });
});

describe('a route that crosses itself (TG-78 cross-review)', () => {
  it('near the crossing on the first pass, a GPS fix closer to the later pass does not jump ahead', async () => {
    await act(async () => { void latest.startNavigation(LOOP_END, [], { leg: 'dropoff' }); });
    await answer(0, loopRoute());

    await moveTo(at(-82.3795));
    await moveTo(at(-82.379));
    // 3 m before the crossing and 4.5 m off Calle A: Calle D, two turns later, is closer.
    await moveTo({ latitude: 23.13004, longitude: -82.37803 });
    expect(latest.currentStep?.name).toBe('Calle A');
    expect(latest.remainingDistance_m).toBeGreaterThan(1700);

    await moveTo(at(-82.3775));
    expect(latest.currentStep?.name).toBe('Calle A');
    expect(latest.remainingDistance_m).toBeGreaterThan(1650);
    expect(fetchNavigationRoute).toHaveBeenCalledTimes(1);
  });

  it('on the later pass, what is left is measured there and reaches the end', async () => {
    await act(async () => { void latest.startNavigation(LOOP_END, [], { leg: 'dropoff' }); });
    await answer(0, loopRoute());

    const path: GeoPoint[] = [
      at(-82.379), at(-82.377), at(-82.3762),
      { latitude: 23.132, longitude: -82.376 }, { latitude: 23.1338, longitude: -82.376 },
      { latitude: 23.134, longitude: -82.377 }, { latitude: 23.134, longitude: -82.3778 },
      { latitude: 23.132, longitude: -82.378 },
    ];
    for (const p of path) await moveTo(p);
    expect(latest.currentStep?.name).toBe('Calle D');

    // At the crossing again, on Calle D: about 445 m are left, not the whole loop.
    await moveTo(at(-82.378));
    expect(latest.remainingDistance_m).toBeGreaterThan(420);
    expect(latest.remainingDistance_m).toBeLessThan(470);

    for (const lat of [23.128, 23.1265, 23.12615, 23.12605]) await moveTo({ latitude: lat, longitude: -82.378 });
    expect(latest.isNavigating).toBe(false);
    expect(fetchNavigationRoute).toHaveBeenCalledTimes(1);
  });

  it('a GPS fix far ahead on the route (the app was in the background) is followed, not rerouted', async () => {
    await act(async () => { void latest.startNavigation(LOOP_END, [], { leg: 'dropoff' }); });
    await answer(0, loopRoute());

    await moveTo(at(-82.3795));
    await moveTo({ latitude: 23.134, longitude: -82.377 });
    expect(latest.currentStep?.name).toBe('Calle C');
    expect(latest.remainingDistance_m).toBeGreaterThan(960);
    expect(latest.remainingDistance_m).toBeLessThan(1020);
    expect(fetchNavigationRoute).toHaveBeenCalledTimes(1);
  });
});

describe('at the spacing of a real trip (a GPS fix every few metres)', () => {
  // 1 m of longitude at this latitude.
  const M = 0.001 / 102.4;

  it.each([4, 8, 16, 25])('a turnaround with no maneuver, a fix every %d m: followed back to the end', async (gap) => {
    await act(async () => { void latest.startNavigation(at(-82.379), [], { leg: 'dropoff' }); });
    await answer(0, backToCornerRoute());

    // 307.2 m out to C, then 204.8 m back to the corner.
    for (let driven = gap; driven < 490 && latest.isNavigating; driven += gap) {
      const east = driven <= 307.2 ? driven : 614.4 - driven;
      await moveTo(at(-82.38 + east * M));
      // Right after the turnaround both passes are the same place within the backtrack.
      expect(Math.abs(latest.remainingDistance_m - (512 - driven)), `at ${driven} m`).toBeLessThanOrEqual(65);
    }
    for (const east of [125, 115, 105, 102.4]) await moveTo(at(-82.38 + east * M));
    expect(latest.isNavigating).toBe(false);
    expect(fetchNavigationRoute).toHaveBeenCalledTimes(1);
  });

  it('on the way out, a fix nearer to the way back of the same street stays on the way out', async () => {
    // The way back is drawn 5.5 m north of the way out (two carriageways).
    const NORTH = LAT + 0.00005;
    const route: NavigationRouteResult = {
      ...outAndBackRoute(),
      coordinates: [[LAT, -82.38], [LAT, -82.379], [LAT, -82.378], [NORTH, -82.378], [NORTH, -82.379], [NORTH, -82.38]],
    };
    await act(async () => { void latest.startNavigation(at(-82.38), [], { leg: 'dropoff' }); });
    await answer(0, route);

    for (let east = 8; east <= 120; east += 8) {
      // 4.4 m north of the way out: 1.1 m from the way back.
      await moveTo({ latitude: LAT + 0.00004, longitude: -82.38 + east * M });
      expect(latest.currentStepIndex, `at ${east} m`).toBe(0);
      expect(latest.remainingDistance_m, `at ${east} m`).toBeGreaterThan(280);
    }
  });

  it('a GPS jump ahead and back, where the route comes back the same street: never on the way back', async () => {
    await act(async () => { void latest.startNavigation(at(-82.38), [], { leg: 'dropoff' }); });
    await answer(0, outAndBackRoute());
    for (let east = 8; east <= 96; east += 8) await moveTo(at(-82.38 + east * M));

    // One fix 80 m too far, then the street again from where the driver was.
    await moveTo(at(-82.38 + 180 * M));
    for (let east = 104; east <= 196; east += 8) {
      await moveTo(at(-82.38 + east * M));
      // 409.6 m less what is driven; the way back would say 104 m at the first one.
      expect(Math.abs(latest.remainingDistance_m - (409.6 - east)), `at ${east} m`).toBeLessThanOrEqual(65);
    }
  });

  // TG-403: the pin is 150 m north of the end of the street, and the driver turns in 40 m before it.
  it.each([['and no stop left', []], ['with a stop still to make', [at(-82.377)]]] as const)('turning in for a pin off the road, %s', async (_name, stops) => {
    const pin: GeoPoint = { latitude: LAT + 150 / 111_195, longitude: -82.376 };
    const turnIn = -82.376 - 40 * M;
    await act(async () => { void latest.startNavigation(pin, [...stops], { leg: 'dropoff' }); });
    await answer(0, eastRoute());
    const read: number[] = [];
    for (let k = 0; k <= 5; k++) {
      await moveTo({ latitude: LAT + ((pin.latitude - LAT) * k) / 30, longitude: turnIn + (40 * M * k) / 30 });
      read.push(latest.remainingDistance_m);
    }
    // Straight in, it goes down; with the stop first, he has to come back to the street.
    for (let i = 1; i < read.length; i++) {
      if (stops.length) expect(read[i]!, read.join(', ')).toBeGreaterThan(read[i - 1]!);
      else expect(read[i]!, read.join(', ')).toBeLessThan(read[i - 1]!);
    }
  });

  it('a fix along a step draws the screen once', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());
    await moveTo(at(-82.3798));
    renders = 0;
    await moveTo(at(-82.3797));
    await moveTo(at(-82.3796));
    expect(renders).toBe(2);
  });
});

describe('the pickup route is still being asked for when the ride moves on (TG-78 cross-review)', () => {
  let status = 'accepted';
  function TripHarness() {
    latest = useInAppNavigation(position, true);
    useTripAutoNavigation({
      rideId: 'ride-1',
      status,
      pickupLocation: PICKUP,
      dropoffLocation: DROPOFF,
      pendingWaypoints: [],
      driverLocation: position,
      inAppNav: latest,
    });
    return null;
  }
  const goTo = async (next: string) => {
    status = next;
    await act(async () => { root.render(createElement(TripHarness)); });
    await act(async () => { await Promise.resolve(); });
  };
  const asked = () => pending.map((p) => (p.to.lat === DROPOFF.latitude ? 'dropoff' : 'pickup'));

  it('the destination route is asked for at once, and the late pickup answer changes nothing', async () => {
    await goTo('accepted');
    expect(asked()).toEqual(['pickup']);
    expect(latest.isLoading).toBe(true);

    await goTo('arrived_at_pickup');
    await goTo('in_progress');
    expect(asked()).toEqual(['pickup', 'dropoff']);

    // On the route that answers, so nothing is asked for again.
    position = { latitude: 23.14, longitude: -82.38 };
    await goTo('in_progress');
    await answer(1, northRoute());
    expect(latest.isNavigating).toBe(true);
    expect(latest.leg).toBe('dropoff');
    await answer(0, eastRoute());
    expect(latest.leg).toBe('dropoff');
    expect(latest.currentStep?.name).toBe('Calle Norte');
    expect(asked()).toEqual(['pickup', 'dropoff']);
  });

  it('the pickup request never answers: the destination one does not wait for it', async () => {
    await goTo('driver_en_route');
    await goTo('in_progress');
    expect(asked()).toEqual(['pickup', 'dropoff']);
    await answer(1, northRoute());
    expect(latest.currentStep?.name).toBe('Calle Norte');
  });

  it('a request for the leg under way is left alone, also when the driver moves', async () => {
    await goTo('accepted');
    position = at(-82.3795);
    await goTo('driver_en_route');
    expect(asked()).toEqual(['pickup']);
    expect(latest.isLoading).toBe(true);
    await answer(0, eastRoute());
    expect(latest.leg).toBe('pickup');
  });

  it('at the destination, a route still being asked for does not start', async () => {
    await goTo('in_progress');
    expect(asked()).toEqual(['dropoff']);
    await goTo('arrived_at_destination');
    expect(latest.isLoading).toBe(false);
    await answer(0, northRoute());
    expect(latest.isNavigating).toBe(false);
  });
});

describe('the voice never says «Llegaste» before the driver taps «Llegué»', () => {
  it('approaching the end of the pickup route, it says the pickup is coming', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'pickup' }); });
    await answer(0, eastRoute());

    for (const lng of [-82.3785, -82.37805, -82.3770, -82.3765, -82.37615, -82.3760]) {
      await moveTo(at(lng));
    }

    const said = speak.mock.calls.map((c) => String(c[0]));
    expect(said.length).toBeGreaterThan(0);
    for (const text of said) expect(text).not.toMatch(/llegaste/i);
    expect(said.some((text) => /punto de recogida/.test(text))).toBe(true);
    expect(said.some((text) => /destino/.test(text))).toBe(false);
    // The route's end stops the navigation by itself.
    expect(latest.isNavigating).toBe(false);
  });

  it('toward the destination it names the destination', async () => {
    await act(async () => { void latest.startNavigation(PICKUP, [], { leg: 'dropoff' }); });
    await answer(0, eastRoute());

    for (const lng of [-82.3785, -82.37805, -82.3765, -82.37615, -82.3760]) {
      await moveTo(at(lng));
    }

    const said = speak.mock.calls.map((c) => String(c[0]));
    for (const text of said) expect(text).not.toMatch(/llegaste/i);
    expect(said.some((text) => /llegando al destino|llegarás al destino/.test(text))).toBe(true);
  });
});
