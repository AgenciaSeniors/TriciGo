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
    fetchNavigationRoute: (from: { lat: number; lng: number }, to: { lat: number; lng: number }) =>
      fetchNavigationRoute(from, to),
  };
});

import * as Speech from 'expo-speech';
import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';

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

const PICKUP = at(-82.376);
const DROPOFF: GeoPoint = { latitude: 23.142, longitude: -82.38 };

let root: Root;
let container: HTMLDivElement;
let latest: UseInAppNavigationReturn;
let position: GeoPoint | null = at(-82.38);

function Harness() {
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
