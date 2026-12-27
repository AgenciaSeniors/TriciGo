// @vitest-environment jsdom
// ============================================================
// What the navigation is for changes while a route is on its way (TG-89, sixth round of #2076).
//
// "Loading", "recalculating" and "stale" were kept in step by hand on each path, and every round
// found a path that left one behind: a recalculation nobody ended after a stop was added without a
// position, the first instruction of the car's road said to a tricycle. This is every request, with
// every change, with and without a position, and every end of the old request.
//
// The two real hooks together, as the trip screen joins them. Only the router and the voice are fake.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { GeoPoint } from '@tricigo/utils';

type Point = { lat: number; lng: number };
type Ask = { points: Point[]; service: string; reply: (route: object | null) => void; fail: (error: Error) => void };
const h = vi.hoisted(() => ({ asks: [] as unknown[], speak: vi.fn() }));
const asks = h.asks as Ask[];
vi.mock('expo-speech', () => ({ speak: h.speak, stop: vi.fn(async () => undefined) }));
vi.mock('@tricigo/api', () => ({
  fetchVehicleNavigationRoute: (points: Point[], service: string) =>
    new Promise((reply, fail) => { h.asks.push({ points, service, reply, fail }); }),
}));
vi.mock('@tricigo/utils', async () => ({
  ...(await import('../../../../../packages/utils/src/geo')),
  ...(await import('../../../../../packages/utils/src/navigation')),
  ...(await import('../../../../../packages/utils/src/tripLeg')),
}));

import { useInAppNavigation, type UseInAppNavigationReturn } from '../useInAppNavigation';
import { useTripAutoNavigation } from '../useTripAutoNavigation';

const at = (lng: number, lat = 23.13): GeoPoint => ({ latitude: lat, longitude: lng });
const HERE = at(-82.38);
const PICKUP = at(-82.374);
const DROPOFF = at(-82.376);
const STOP = at(-82.378);
const SECOND_STOP = at(-82.377);
const point = ({ latitude, longitude }: GeoPoint) => ({ lat: latitude, lng: longitude });

/** A route along a street of its own, so what is said and drawn tells which answer it was. */
function road(name: string, status?: 'avoided' | 'unavoidable') {
  const step = (type: string, lng: number, distance_m: number) => ({
    distance_m, duration_s: distance_m / 5, name, maneuver_type: type, maneuver_modifier: '', maneuver_location: [23.13, lng], geometry: [],
  });
  return {
    street: name, coordinates: [[23.13, -82.38], [23.13, -82.378], [23.13, -82.376]], distance_m: 410, duration_s: 82,
    steps: [step('depart', -82.38, 410), step('arrive', -82.376, 0)],
    ...(status ? { vehicle_route: { status, place: 'Túnel de la bahía' } } : {}),
  };
}

let root: Root;
let nav: UseInAppNavigationReturn;
let trip: { position: GeoPoint | null; status: string; stops: GeoPoint[]; service: string };
function Harness() {
  nav = useInAppNavigation(trip.position, true, trip.service);
  useTripAutoNavigation({
    rideId: 'ride-1', status: trip.status, pickupLocation: PICKUP, dropoffLocation: DROPOFF,
    pendingWaypoints: trip.stops, driverLocation: trip.position, inAppNav: nav,
  });
  return null;
}
const set = (next: Partial<typeof trip>) => act(async () => {
  trip = { ...trip, ...next };
  root.render(createElement(Harness));
});
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answer = (ask: Ask, route: object | null) => act(async () => { ask.reply(route); });
const said = () => h.speak.mock.calls.map((c) => c[0] as string).join(' | ');
/** What the map of the trip draws: DriverTripView shares no stale route. */
const drawn = () => (nav.isNavigating && !nav.isStale ? nav.routeCoordinates : []);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-26T15:00:00Z'));
  asks.length = 0;
  // The welcome of the trip ends, and the first instruction follows it.
  h.speak.mockReset().mockImplementation((_text: string, options?: { onDone?: () => void }) => { options?.onDone?.(); });
  root = createRoot(document.createElement('div'));
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); });

const CHANGES: Record<string, { change: Partial<typeof trip>; via: GeoPoint[]; to: GeoPoint; service: string }> = {
  'a stop is added': { change: { stops: [STOP, SECOND_STOP] }, via: [STOP, SECOND_STOP], to: DROPOFF, service: 'auto_standard' },
  'a stop is left behind': { change: { stops: [] }, via: [], to: DROPOFF, service: 'auto_standard' },
  'the vehicle changes': { change: { service: 'triciclo_basico' }, via: [STOP], to: DROPOFF, service: 'triciclo_basico' },
  'the leg changes': { change: { status: 'in_progress' }, via: [STOP], to: DROPOFF, service: 'auto_standard' },
};

/** Leaves the request named by `phase` on its way, for the trip before the change. */
async function until(phase: 'first request' | 'reroute' | 'retry', change: string): Promise<Ask> {
  trip = {
    position: HERE, stops: [STOP], service: 'auto_standard',
    status: change === 'the leg changes' ? 'driver_en_route' : 'in_progress',
  };
  await set({});
  expect(asks).toHaveLength(1);
  if (phase !== 'first request') {
    await answer(asks[0]!, road('Calle Vieja', phase === 'retry' ? 'unavoidable' : undefined));
    expect(nav.isNavigating).toBe(true);
    if (phase === 'reroute') await set({ position: at(-82.379, 23.1306) }); // 60 m off the route
    else await pass(30_000);
    expect(asks).toHaveLength(2);
  }
  h.speak.mockClear();
  return asks.at(-1)!;
}

describe.each(['first request', 'reroute', 'retry'] as const)('during the %s', (phase) => {
  describe.each(Object.keys(CHANGES))('%s', (what) => {
    describe.each([['with a position', true], ['without one', false]] as const)('%s', (_where, located) => {
      it.each(['comes', 'fails', 'never comes'] as const)('and the old answer %s', async (end) => {
        const old = await until(phase, what);
        const before = asks.length;
        const { change, via, to, service } = CHANGES[what]!;
        if (!located) await set({ position: null });
        await set(change);
        const nothingOld = () => {
          expect(said()).toBe('');
          expect(drawn()).toEqual([]);
          expect([nav.steps, nav.currentStep, nav.progress]).toEqual([[], null, null]);
        };
        nothingOld();
        if (end === 'comes') await answer(old, road('Calle Vieja'));
        if (end === 'fails') await act(async () => { old.fail(new Error('no network')); });
        nothingOld();

        if (!located) {
          expect(asks).toHaveLength(before);
          await set({ position: HERE });
        }
        // One request, and it is for the trip as it is now.
        expect(asks).toHaveLength(before + 1);
        const asked = asks.at(-1)!;
        expect(asked.points.slice(1)).toEqual([...via, to].map(point));
        expect(asked.service).toBe(service);
        nothingOld();

        await answer(asked, road('Calle Nueva'));
        expect(said()).toContain('Calle Nueva');
        expect(said()).not.toContain('Calle Vieja');
        expect(nav).toMatchObject({ isNavigating: true, isLoading: false, isRerouting: false, isStale: false, leg: 'dropoff' });
        expect(nav.currentStep?.name).toBe('Calle Nueva');
        await pass(600_000);
        expect(asks).toHaveLength(before + 1);
      });
    });
  });
});

// Codex's two cases as it wrote them.
it('a stop added without a position during a reroute does not leave it recalculating for ever', async () => {
  const old = await until('reroute', 'a stop is added');
  await set({ position: null });
  await set({ stops: [STOP, SECOND_STOP] });
  expect(nav).toMatchObject({ isStale: true, isRerouting: false });
  await answer(old, road('Calle Vieja'));
  await set({ position: HERE });
  expect(nav.isRerouting).toBe(true);
  await answer(asks.at(-1)!, road('Calle Nueva'));
  expect(nav).toMatchObject({ isStale: false, isRerouting: false });
});

it('a vehicle changed before the first answer does not hear the road of the one before, even if its own never comes', async () => {
  const old = await until('first request', 'the vehicle changes');
  await set({ service: 'triciclo_basico' });
  await answer(old, road('OLD CAR ROAD'));
  await answer(asks.at(-1)!, null);
  expect(said()).toBe('');
  expect(nav).toMatchObject({ isNavigating: false, isLoading: false, routeCoordinates: [] });
});

it('a route of the new stops that is lost is asked for again, also when the time comes without a position', async () => {
  await until('reroute', 'a stop is added');
  await set({ stops: [STOP, SECOND_STOP] });
  await answer(asks.at(-1)!, null);
  expect(nav).toMatchObject({ isStale: true, isRerouting: false });
  const before = asks.length;
  await set({ position: null });
  await pass(30_000);
  expect(asks).toHaveLength(before);
  await set({ position: HERE });
  expect(asks).toHaveLength(before + 1);
});

it('back to the stops of before, the route of before is not taken up again: it is asked for from here', async () => {
  await until('reroute', 'a stop is added');
  await set({ stops: [STOP, SECOND_STOP] });
  const before = asks.length;
  await set({ stops: [STOP] });
  expect(nav.isStale).toBe(true);
  expect(asks).toHaveLength(before + 1);
});

// Seventh round: the change and a new position in the same render. The effects of that render still
// hold the route of before, near its next corner or at its end.
/** Out along one street and left into another at -82.378; `end` is where it finishes. */
function cornered(status?: 'unavoidable') {
  const old = road('Calle Vieja', status);
  const [depart, arrive] = old.steps as [object, object];
  return { ...old, steps: [
    { ...depart, distance_m: 205 },
    { ...depart, distance_m: 205, name: 'Calle Antigua', maneuver_type: 'turn', maneuver_modifier: 'left', maneuver_location: [23.13, -82.378] },
    arrive,
  ] };
}
const NEAR_CORNER = at(-82.3784); // 41 m before it
const AT_CORNER = at(-82.3781); // 10 m before it
const AT_END = at(-82.37605); // 5 m before the end

describe.each([
  ['the vehicle changes', { service: 'triciclo_basico' }],
  ['a stop is added', { stops: [STOP, SECOND_STOP] }],
] as [string, Partial<typeof trip>][])('%s as the driver moves', (_what, change) => {
  beforeEach(async () => {
    trip = { position: HERE, stops: [STOP], service: 'auto_standard', status: 'in_progress' };
    await set({});
    await answer(asks[0]!, cornered());
    h.speak.mockClear();
  });

  it.each([['near the corner', NEAR_CORNER], ['at the corner', AT_CORNER]])('%s, the turn of before is not said', async (_where, position) => {
    await set({ ...change, position });
    expect(said()).toBe('');
    expect(nav).toMatchObject({ isStale: true, currentStepIndex: 0 });
    expect(asks).toHaveLength(2);
  });

  it.each([
    ['never comes', undefined],
    ['is lost', null],
    ['is one this vehicle may not take', cornered('unavoidable')],
  ])('nor when the new route %s', async (_how, route) => {
    await set({ ...change, position: NEAR_CORNER });
    if (route !== undefined) await answer(asks[1]!, route);
    await set({ position: AT_CORNER });
    expect(said()).toBe('');
    expect(nav.steps).toEqual([]);
  });

  it('at the end of the route of before, the navigation goes on to the new one', async () => {
    await set({ position: AT_CORNER });
    await set({ position: at(-82.377) });
    h.speak.mockClear();
    await set({ ...change, position: AT_END });
    expect(said()).toBe('');
    expect(nav).toMatchObject({ isNavigating: true, isStale: true });
    await answer(asks[1]!, road('Calle Nueva'));
    expect(said()).toContain('Calle Nueva');
  });
});

it('a route that comes in the same render as another vehicle is not said', async () => {
  trip = { position: HERE, stops: [], service: 'auto_standard', status: 'in_progress' };
  await set({});
  await act(async () => {
    asks[0]!.reply(road('Calle Vieja'));
    await Promise.resolve();
    trip = { ...trip, service: 'triciclo_basico' };
    root.render(createElement(Harness));
  });
  expect(said()).toBe('');
  expect(asks.at(-1)!.service).toBe('triciclo_basico');
});

it('without a change, the corner is said and passed as always', async () => {
  trip = { position: HERE, stops: [], service: 'auto_standard', status: 'in_progress' };
  await set({});
  await answer(asks[0]!, cornered());
  h.speak.mockClear();
  await set({ position: NEAR_CORNER });
  expect(said()).toContain('Calle Antigua');
  await set({ position: AT_CORNER });
  expect(nav.currentStepIndex).toBe(1);
});

// Codex on #2076, eighth round: the «Guía» at the pickup goes to the destination, and it stayed with the stops of before.
it('a stop added while the driver waits at the pickup stops the guide until the route through it comes', async () => {
  trip = { position: HERE, stops: [], service: 'auto_standard', status: 'arrived_at_pickup' };
  await set({});
  expect(asks).toHaveLength(0);
  await act(async () => { void nav.startNavigation(DROPOFF, [], { leg: 'dropoff' }); });
  await answer(asks[0]!, road('Calle Vieja'));
  expect(asks).toHaveLength(1);
  h.speak.mockClear();

  await set({ stops: [STOP] });
  expect(asks).toHaveLength(2);
  expect(asks[1]!.points).toEqual([HERE, STOP, DROPOFF].map(point));
  expect(nav).toMatchObject({ isNavigating: true, isStale: true, steps: [] });
  await set({ position: at(-82.3799) });
  expect(said()).toBe('');
  await answer(asks[1]!, road('Calle Nueva'));
  expect(said()).toContain('Calle Nueva');
  await set({ status: 'in_progress' }); // the same guide goes on
  expect(asks).toHaveLength(2);
});
