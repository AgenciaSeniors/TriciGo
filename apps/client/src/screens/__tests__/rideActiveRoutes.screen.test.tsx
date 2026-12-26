// ============================================================
// The trip bar and the routes behind it (TG-71, third review of #1390).
//
// R1: the rider adds a stop. The planned route through it answers before the
// live one, which still skips the stop and winds enough to pass for the right
// one: the bar said 51 % with the driver at the pickup, and kept it for the
// rest of the trip after the right route answered.
//
// The real screen and the real route hooks run here. Only the routing service
// is replaced: the test decides when, and whether, each request is answered.
// Whatever the order, once the routes answered the bar says what the driver
// covered of the trip, and no route leaves its measure behind.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { AppState } from 'react-native';
import { tr } from '@tricigo/screen-test/i18n';
import { getButton, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { polylineLengthM, projectPointOnPolyline, type GeoPoint } from '@tricigo/utils';
import { rideService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

type LatLng = { lat: number; lng: number };
interface RouteRequest {
  points: LatLng[];
  answer: (route: GeoPoint[] | null) => void;
}

const driver = vi.hoisted(() => ({ current: null as unknown, listeners: new Set<() => void>() }));
const routing = vi.hoisted(() => ({ requests: [] as unknown[] }));
const requests = routing.requests as RouteRequest[];

vi.mock('@tricigo/utils', async (original) => {
  const ask = (points: LatLng[]) =>
    new Promise((resolve) => {
      routing.requests.push({
        points,
        answer: (route: GeoPoint[] | null) =>
          resolve(route && {
            coordinates: route.map((p) => [p.latitude, p.longitude]),
            distance_m: Math.round(polylineLengthM(route)),
            duration_s: 600,
          }),
      } satisfies RouteRequest);
    });
  return {
    ...(await original<typeof import('@tricigo/utils')>()),
    fetchRoute: (from: LatLng, to: LatLng) => ask([from, to]),
    fetchMultiStopRoute: (points: LatLng[]) => ask(points),
  };
});

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { routeCoordinates?: GeoPoint[] | null; driverToPickupRoute?: GeoPoint[] | null; waypointStatuses?: string[] }) =>
    createElement('div', {
      'data-testid': 'ride-map',
      'data-route': JSON.stringify(props.routeCoordinates ?? null),
      'data-approach': JSON.stringify(props.driverToPickupRoute ?? null),
      'data-stops': props.waypointStatuses?.join(),
    }),
}));
vi.mock('@/hooks/useDriverPosition', async () => {
  const React = await import('react');
  const subscribe = (listener: () => void) => {
    driver.listeners.add(listener);
    return () => driver.listeners.delete(listener);
  };
  return {
    useDriverPositionWithCache: () => ({
      position: React.useSyncExternalStore(subscribe, () => driver.current),
      isCached: false,
      cachedAt: null,
      isStale: false,
    }),
    useDriverPosition: () => driver.current,
  };
});
// The search of "Agregar parada": one result, the stop of these tests.
vi.mock('@/components/AddressSearchInput', () => ({
  AddressSearchInput: (props: { onSelect: (address: string, location: GeoPoint) => void }) =>
    createElement('button', { onClick: () => props.onSelect('Parada', { latitude: 23.1267, longitude: -82.3497 }) }, 'Elegir la parada'),
}));
// Not what is tested: the minutes, and the OSRM request behind them.
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));

// ── The reviewer's trip: without the stop the road winds north; with it, south
// and through the stop. Both are much longer than the straight line. ──
const PICKUP: GeoPoint = { latitude: 23.1357, longitude: -82.3597 };
const DROPOFF: GeoPoint = { latitude: 23.1357, longitude: -82.3397 };
const STOP: GeoPoint = { latitude: 23.1267, longitude: -82.3497 };
const NORTH: GeoPoint = { latitude: 23.1507, longitude: -82.3497 };
const SOUTH: GeoPoint = { latitude: 23.1057, longitude: -82.3697 };
const DIRECT = [PICKUP, NORTH, DROPOFF];
const VIA_STOP = [PICKUP, SOUTH, STOP, DROPOFF];
const DIRECT_M = polylineLengthM(DIRECT);
const VIA_STOP_M = polylineLengthM(VIA_STOP);

const between = (a: GeoPoint, b: GeoPoint, t: number): GeoPoint => ({
  latitude: a.latitude + (b.latitude - a.latitude) * t,
  longitude: a.longitude + (b.longitude - a.longitude) * t,
});
/** What is left of a road from a point: what the service answers for it. */
function rest(road: GeoPoint[], from: GeoPoint): GeoPoint[] {
  const { segmentIndex } = projectPointOnPolyline(from, road);
  return [from, ...road.slice(segmentIndex + 1)];
}

const at = (p: LatLng, q: GeoPoint) => Math.abs(p.lat - q.latitude) < 1e-9 && Math.abs(p.lng - q.longitude) < 1e-9;
const asksFor = (stops: GeoPoint[]) => (r: RouteRequest) =>
  r.points.length === stops.length + 2 && stops.every((s, i) => at(r.points[i + 1]!, s));

/**
 * Takes the oldest request for these stops out of the queue. At the pickup the
 * planned and the live route are asked between the same points; the screen
 * asks for the planned one first.
 */
async function take(stops: GeoPoint[]): Promise<RouteRequest> {
  await waitFor(() => expect(requests.some(asksFor(stops))).toBe(true), 5000);
  return requests.splice(requests.findIndex(asksFor(stops)), 1)[0]!;
}
async function answer(request: RouteRequest, route: GeoPoint[] | null) {
  await act(async () => {
    request.answer(route);
    await Promise.resolve();
  });
}

const bar = () => Number(/(\d+)%/.exec(screenText())?.[1] ?? NaN);
const kmLeft = () => Number(/([\d.]+) km restantes/.exec(screenText())?.[1] ?? NaN);
const drawn = () =>
  JSON.parse(document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-route') ?? 'null') as GeoPoint[] | null;
/** The bar and the distance left both say this much of the trip is ahead. */
async function expectLeft(leftM: number, totalM: number) {
  await waitFor(() => {
    expect(kmLeft()).toBeCloseTo(leftM / 1000, 1);
    expect(Math.abs(bar() - Math.max(0, 1 - leftM / totalM) * 100)).toBeLessThanOrEqual(1);
  }, 5000);
}

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'auto_standard', status: 'in_progress', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: PICKUP, pickup_address: 'El Capitolio', dropoff_location: DROPOFF, dropoff_address: 'Regla',
  estimated_fare_cup: 1544, estimated_distance_m: Math.round(DIRECT_M), estimated_duration_s: 600,
  final_fare_cup: null, scheduled_at: null, is_scheduled: false, accepted_at: new Date().toISOString(),
  canceled_at: null, share_token: null, created_at: new Date().toISOString(),
};

let backend: FakeSupabase;
/** The ride's stops on the server, and the app's realtime refetch. */
let stopRows: Array<{ id: string; location: GeoPoint; arrived_at?: string | null; departed_at: string | null }>;
let onStopsChanged: () => void;
let clockMs: number;

beforeEach(async () => {
  requests.length = 0;
  driver.listeners.clear();
  stopRows = [];
  // The live route waits 3 s between requests: each driver move is 10 s later.
  clockMs = 0;
  const realNow = Date.now.bind(Date);
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + clockMs);
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(((_id: string, onInsert: () => void) => {
    onStopsChanged = onInsert;
    return { unsubscribe: () => {} };
  }) as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () =>
    // As the server answers: the coordinates on their own, not in a `location`.
    json(stopRows.map(({ location, ...row }, i) => ({ address: 'Parada', sort_order: i + 1, arrived_at: null, ...location, ...row }))),
  );
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function open(position: GeoPoint, ride = RIDE) {
  driver.current = position;
  useRideStore.getState().setActiveRide(ride as never);
  useRideStore.getState().setRideWithDriver({ ...ride, driver_name: 'QA Auto', vehicle_type: 'auto' } as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}

// TG-43 R9-01: rendering the sheet on its own did not catch the missing
// entry point. Open it from the actual ride and let the trip start underneath.
it.each(['accepted', 'driver_en_route', 'arrived_at_pickup'])(
  'opens the fare split from %s and removes the invitation when the trip starts',
  async status => {
    const ride = { ...RIDE, status, payment_method: 'tricicoin', estimated_fare_trc: RIDE.estimated_fare_cup };
    const title = tr('ride.split_fare', { ns: 'rider' });
    const explanation = tr('ride.split_explanation', { ns: 'rider' });
    await open(PICKUP, ride);
    expect(screenText()).not.toContain(explanation);
    await press(getButton(title));
    await waitFor(() => expect(screenText()).toContain(explanation));

    await act(async () => {
      const store = useRideStore.getState();
      store.setActiveRide({ ...store.activeRide!, status: 'in_progress' });
    });
    expect(queryAllButtons(title)).toHaveLength(0);
    // jsdom does not finish CSS animations. Complete the slide on the
    // React Native Web modal portal. A still-visible sheet ignores dismissal.
    await act(async () => {
      document.querySelectorAll('body > div > div').forEach(node => {
        if (node.textContent?.includes(explanation)) {
          node.dispatchEvent(new Event('animationend', { bubbles: true }));
          node.dispatchEvent(new Event('webkitAnimationEnd', { bubbles: true }));
        }
      });
    });
    expect(screenText()).not.toContain(explanation);
  },
);

it('keeps the split estimates in CUP visible during the ride', { timeout: 30_000 }, async () => {
  backend.onPath('/rest/v1/ride_splits', () => json([{
    id: 'split', ride_id: RIDE.id, user_id: 'participant',
    share_pct: 50, accepted_at: RIDE.accepted_at, payment_status: 'pending',
  }]));
  const splitRide = {
    ...RIDE, is_split: true, payment_method: 'tricicoin',
    estimated_fare_cup: 4569, estimated_fare_trc: 4569,
  };
  await open(PICKUP, splitRide);
  await waitFor(() => expect(screenText()).toContain('2,284 CUP'));
  expect(screenText()).toContain('Tu parte estimada');
  expect(screenText()).toContain('2,285 CUP');
});
async function drive(position: GeoPoint) {
  clockMs += 10_000;
  await act(async () => {
    driver.current = position;
    driver.listeners.forEach((listener) => listener());
  });
}
async function setStops(rows: typeof stopRows) {
  stopRows = rows;
  await act(async () => {
    onStopsChanged();
    await Promise.resolve();
  });
}
const PENDING = { id: 'wp-1', location: STOP, departed_at: null };

/** The trip without stops, with both routes answered and the driver at `position`. */
async function openOnDirect(position: GeoPoint) {
  await open(position);
  await answer(await take([]), DIRECT);
  await answer(await take([]), rest(DIRECT, position));
  await expectLeft(polylineLengthM(rest(DIRECT, position)), DIRECT_M);
}

// TG-8: the driver's position comes once a second, and each one threw away the answer that was on its
// way. On a network that takes longer than that, the way to the pickup and the live route never showed.
describe('a routing service slower than the driver', () => {
  const approach = () =>
    JSON.parse(document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-approach') ?? 'null') as GeoPoint[] | null;

  it('the way to the pickup is drawn although the driver moved while it was asked', async () => {
    await open(NORTH, { ...RIDE, status: 'driver_en_route' });
    const fromDriver = (r: RouteRequest) => at(r.points[0]!, NORTH) && at(r.points[1]!, PICKUP);
    await waitFor(() => expect(requests.some(fromDriver)).toBe(true), 5000);
    const asked = requests.splice(requests.findIndex(fromDriver), 1)[0]!;
    await drive(between(NORTH, PICKUP, 0.02));
    await drive(between(NORTH, PICKUP, 0.04));
    await answer(asked, [NORTH, PICKUP]);
    expect(approach()).toEqual([NORTH, PICKUP]);
  }, 30_000);

  it('the live route of the trip too', async () => {
    await open(PICKUP);
    await answer(await take([]), null);
    const live = await take([]);
    await drive(between(PICKUP, NORTH, 0.02));
    await answer(live, DIRECT);
    expect(drawn()).toEqual(DIRECT);
  }, 30_000);

  it('an answer for another part of the ride is dropped', async () => {
    await open(NORTH, { ...RIDE, status: 'driver_en_route' });
    const fromDriver = (r: RouteRequest) => at(r.points[0]!, NORTH) && at(r.points[1]!, PICKUP);
    await waitFor(() => expect(requests.some(fromDriver)).toBe(true), 5000);
    const asked = requests.splice(requests.findIndex(fromDriver), 1)[0]!;
    await act(async () => {
      const store = useRideStore.getState();
      store.setActiveRide({ ...store.activeRide!, status: 'arrived_at_pickup' });
    });
    await answer(asked, [NORTH, PICKUP]);
    expect(approach()).toBeNull();
  }, 30_000);
});

describe('a stop added during the trip', () => {
  it('the planned route through it answers first: the driver at the pickup stays at 0 % (the reviewer\'s case)', async () => {
    await openOnDirect(PICKUP);
    await setStops([PENDING]);
    const planned = await take([STOP]);
    const live = await take([STOP]);

    await answer(planned, VIA_STOP);
    // Measured on the route through the stop, which is also the one drawn.
    await expectLeft(VIA_STOP_M, VIA_STOP_M);
    expect(drawn()).toEqual(VIA_STOP);

    await answer(live, VIA_STOP);
    await expectLeft(VIA_STOP_M, VIA_STOP_M);
  }, 30_000);

  it('the live route answers first, half way down the old road', async () => {
    const here = between(PICKUP, NORTH, 0.5);
    await openOnDirect(here);
    await setStops([PENDING]);
    const planned = await take([STOP]);
    const live = await take([STOP]);

    const back = [here, PICKUP, SOUTH, STOP, DROPOFF];
    await answer(live, back);
    await waitFor(() => expect(kmLeft()).toBeCloseTo(polylineLengthM(back) / 1000, 1), 5000);
    await answer(planned, VIA_STOP);
    // More is left than the whole trip: nothing of it is behind.
    await expectLeft(polylineLengthM(back), VIA_STOP_M);
    expect(bar()).toBe(0);
  }, 30_000);

  it('a late answer for the route without the stop changes nothing', async () => {
    await open(PICKUP);
    await answer(await take([]), DIRECT);
    const late = await take([]);
    await setStops([PENDING]);
    await answer(await take([STOP]), VIA_STOP);
    await expectLeft(VIA_STOP_M, VIA_STOP_M);

    await answer(late, DIRECT);
    await expectLeft(VIA_STOP_M, VIA_STOP_M);
    expect(drawn()).toEqual(VIA_STOP);

    // The driver moves on: the live route is asked again, through the stop.
    const here = between(PICKUP, SOUTH, 0.5);
    await drive(here);
    await answer(await take([STOP]), rest(VIA_STOP, here));
    await expectLeft(polylineLengthM(rest(VIA_STOP, here)), VIA_STOP_M);
  }, 30_000);
});

describe('a stop taken out of the trip, or left', () => {
  async function openViaStop(position: GeoPoint) {
    stopRows = [PENDING];
    await open(position);
    // Asked before the stops loaded, and then through the stop.
    await answer(await take([]), DIRECT);
    const late = await take([]);
    await answer(await take([STOP]), VIA_STOP);
    await answer(late, rest(DIRECT, position));
    await drive(between(position, rest(VIA_STOP, position)[1]!, 0.01));
    await answer(await take([STOP]), rest(VIA_STOP, driver.current as GeoPoint));
    await expectLeft(polylineLengthM(rest(VIA_STOP, driver.current as GeoPoint)), VIA_STOP_M);
  }

  it.each(['planned first', 'live first'])('removed: the bar is measured again on the trip without it (%s)', async (order) => {
    await openViaStop(PICKUP);
    const here = driver.current as GeoPoint;
    await setStops([]);
    const planned = await take([]);
    const live = await take([]);
    const direct = [here, ...DIRECT.slice(1)];
    if (order === 'planned first') await answer(planned, DIRECT);
    await answer(live, direct);
    if (order !== 'planned first') {
      // The only planned length so far goes through the stop: not this trip's.
      await expectLeft(polylineLengthM(direct), DIRECT_M);
      await answer(planned, DIRECT);
    }
    await expectLeft(polylineLengthM(direct), DIRECT_M);
    expect(bar()).toBeLessThanOrEqual(1);
  }, 30_000);

  it('left: the bar goes on from the stop', async () => {
    await openViaStop(between(SOUTH, STOP, 0.5));
    await drive(STOP);
    const leftAtStop = polylineLengthM([STOP, DROPOFF]);
    await expectLeft(leftAtStop, VIA_STOP_M);

    await setStops([{ ...PENDING, departed_at: new Date().toISOString() }]);
    await expectLeft(leftAtStop, VIA_STOP_M);
    await answer(await take([]), [STOP, DROPOFF]);
    await drive(between(STOP, DROPOFF, 0.5));
    await expectLeft(leftAtStop / 2, VIA_STOP_M);
  }, 30_000);
});

describe('a stop is done only when the driver marks it', () => {
  // The rider's phone cannot tell a visit from going by (#1435 reviews).
  /** A point this many meters east of the stop. */
  const east = (metres: number): GeoPoint => ({ latitude: STOP.latitude, longitude: STOP.longitude + metres / 102_250 });
  const offRoad: GeoPoint = { latitude: STOP.latitude + 0.002, longitude: east(600).longitude };
  const now = () => new Date().toISOString();
  /** No answer for what was asked so far: the live route waits for one before asking again. */
  async function failAll() {
    while (requests.length > 0) await answer(requests.shift()!, null);
  }

  it('no mark: still to come, though the driver goes by it and on', async () => {
    stopRows = [PENDING];
    await open(east(-100));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    for (const metres of [0, 10, 200, 400]) {
      await failAll();
      await drive(east(metres));
    }
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).toContain('Con la parada incluida');
    expect(screenText()).not.toMatch(/YA PASÓ|YA LLEGÓ/);

    // Another street: the route is asked again, through the stop.
    await failAll();
    await drive(offRoad);
    await take([STOP]);
    expect(requests.some(asksFor([]))).toBe(false);
  }, 30_000);

  it('the arrival marked: nothing goes to it any more, wherever the driver is', async () => {
    stopRows = [PENDING];
    await open(east(-400));
    await waitFor(() => expect(screenText()).toContain('Con la parada incluida'), 5000);
    await failAll();

    await setStops([{ ...PENDING, arrived_at: now() }]);
    await answer(await take([]), [driver.current as GeoPoint, DROPOFF]);
    await waitFor(() => expect(kmLeft()).toBeCloseTo(polylineLengthM([driver.current as GeoPoint, DROPOFF]) / 1000, 1), 5000);
    // The driver may still be there: not "ya pasó" until going on.
    expect(screenText()).toContain('PARADA 1 · YA LLEGÓ');
    expect(screenText()).not.toMatch(/PRÓXIMA PARADA|YA PASÓ|incluida/);

    await setStops([{ ...PENDING, arrived_at: now(), departed_at: now() }]);
    await waitFor(() => expect(screenText()).toContain('PARADA 1 · YA PASÓ'), 5000);
  }, 30_000);

  describe('marked before getting to it, with no new route (#1435 review R1-01)', () => {
    // VIA_STOP goes a long way around by the south to the stop.
    const guessM = (...points: GeoPoint[]) => polylineLengthM(points) * 1.3;
    async function openOnDetour(position: GeoPoint, rows: typeof stopRows, road: GeoPoint[]) {
      stopRows = rows;
      await open(position);
      await waitFor(() => expect(screenText()).toMatch(/incluidas?/), 5000);
      const stops = rows.map((row) => row.location);
      await failAll();
      await drive(between(position, road[1]!, 0.01));
      await answer(await take(stops), rest(road, driver.current as GeoPoint));
      await waitFor(() => expect(kmLeft()).toBeCloseTo(polylineLengthM(rest(road, driver.current as GeoPoint)) / 1000, 1), 5000);
    }

    it('from far: the distance and the bar leave it out at once, and go on without it', async () => {
      await openOnDetour(PICKUP, [PENDING], VIA_STOP);
      await setStops([{ ...PENDING, arrived_at: now() }]);
      for (const t of [0.01, 0.2, 0.5]) {
        if (t > 0.01) await drive(between(PICKUP, SOUTH, t));
        const left = guessM(driver.current as GeoPoint, DROPOFF);
        await waitFor(() => expect(kmLeft()).toBeCloseTo(left / 1000, 1), 5000);
        await failAll();
        expect(kmLeft()).toBeCloseTo(left / 1000, 1);
      }
      expect(screenText()).toContain('PARADA 1 · YA LLEGÓ');
    }, 30_000);

    it('from close: what is left of the route after it', async () => {
      await openOnDetour(between(SOUTH, STOP, 0.5), [PENDING], [SOUTH, STOP, DROPOFF]);
      await drive(east(-30));
      await setStops([{ ...PENDING, arrived_at: now() }]);
      await failAll();
      await waitFor(() => expect(kmLeft()).toBeCloseTo(polylineLengthM([STOP, DROPOFF]) / 1000, 1), 5000);
    }, 30_000);

    it('two stops, the second one marked from far: only the first one counts', async () => {
      const second: GeoPoint = { latitude: DROPOFF.latitude + 0.02, longitude: DROPOFF.longitude };
      const rows = [PENDING, { id: 'wp-2', location: second, departed_at: null }];
      await openOnDetour(PICKUP, rows, [PICKUP, SOUTH, STOP, second, DROPOFF]);
      await setStops([rows[0]!, { ...rows[1]!, arrived_at: now() }]);
      await failAll();
      await waitFor(() => expect(kmLeft()).toBeCloseTo(guessM(driver.current as GeoPoint, STOP, DROPOFF) / 1000, 1), 5000);
      expect(screenText()).toContain('Con la parada incluida');
    }, 30_000);
  });

  it('two stops, the first one marked: only the second one counts', async () => {
    const second = east(600);
    stopRows = [PENDING, { id: 'wp-2', location: second, departed_at: null }];
    await open(east(-100));
    await waitFor(() => expect(screenText()).toContain('Con 2 paradas incluidas'), 5000);
    const onMap = () => document.querySelector('[data-testid="ride-map"]')!.getAttribute('data-stops');
    expect(onMap()).toBe('current,pending');
    await failAll();

    // By both of them, and only the first one marked.
    await drive(second);
    await drive(east(900));
    await failAll();
    await setStops([{ ...PENDING, arrived_at: now() }, stopRows[1]!]);
    await waitFor(() => expect(screenText()).toContain('PARADA 1 · YA LLEGÓ'), 5000);
    expect(screenText().match(/PRÓXIMA PARADA/g)).toHaveLength(1);
    expect(screenText()).toContain('Con la parada incluida');
    expect(onMap()).toBe('completed,current');
    await take([second]);
  }, 30_000);

  it('the app opened after the mark: the server says so', async () => {
    stopRows = [{ ...PENDING, arrived_at: now() }];
    await open(east(400));
    await waitFor(() => expect(screenText()).toContain('PARADA 1 · YA LLEGÓ'), 5000);
    await failAll();
    await drive(offRoad);
    await take([]);
    expect(requests.some(asksFor([STOP]))).toBe(false);
  }, 30_000);
});

describe('the list of stops', () => {
  it('is read again when the app comes back: the live channel may have missed a change', async () => {
    const listeners: Array<(state: string) => void> = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: () => {} };
    }) as never);
    stopRows = [PENDING];
    await open(PICKUP);
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);

    stopRows = [{ ...PENDING, departed_at: new Date().toISOString() }];
    await act(async () => { listeners.forEach((listener) => listener('active')); });
    await waitFor(() => expect(screenText()).toContain('YA PASÓ'), 5000);
  }, 30_000);

  it('is asked for again when the first request is lost', async () => {
    let asked = 0;
    stopRows = [PENDING];
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => {
      asked++;
      if (asked === 1) throw new TypeError('Network request failed');
      return json(stopRows.map(({ location, ...row }) => ({ address: 'Parada', sort_order: 1, arrived_at: null, ...location, ...row })));
    });
    await open(PICKUP);
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 9000);
    expect(asked).toBe(2);
  }, 30_000);

  it('keeps a stop just added when an older answer, without it, comes late', async () => {
    let answerOld!: (rows: unknown) => void;
    vi.spyOn(rideService, 'estimateWaypointAddition').mockResolvedValue({ extraDistanceKm: 1, extraFareCup: 100 } as never);
    vi.spyOn(rideService, 'addWaypointToActiveRide').mockResolvedValue({ id: PENDING.id, address: 'Parada', sort_order: 1 } as never);
    vi.spyOn(rideService, 'getRideWaypoints')
      .mockImplementationOnce(() => new Promise((resolve) => { answerOld = resolve as never; }))
      .mockRejectedValue(new TypeError('Network request failed'));
    await open(PICKUP);
    await press(getButton('Agregar parada'));
    await press(getButton('Elegir la parada'));
    await waitFor(() => getButton('Confirmar parada'), 5000);
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);

    await act(async () => { answerOld([]); });
    expect(screenText()).toContain('PRÓXIMA PARADA');
  }, 30_000);

  it('shows once a stop that the live channel brought before the answer to adding it', async () => {
    let added!: (stop: unknown) => void;
    vi.spyOn(rideService, 'estimateWaypointAddition').mockResolvedValue({ extraDistanceKm: 1, extraFareCup: 100 } as never);
    vi.spyOn(rideService, 'addWaypointToActiveRide').mockImplementation(() => new Promise((resolve) => { added = resolve as never; }));
    await open(PICKUP);
    await press(getButton('Agregar parada'));
    await press(getButton('Elegir la parada'));
    await waitFor(() => getButton('Confirmar parada'), 5000);
    await press(getButton('Confirmar parada'));
    await setStops([PENDING]);
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);

    // Nothing after this answers: the list on screen is what the app made of the two.
    vi.spyOn(rideService, 'getRideWaypoints').mockRejectedValue(new TypeError('Network request failed'));
    await act(async () => { added({ id: PENDING.id, address: 'Parada', sort_order: 1 }); });
    await waitFor(() => expect(screenText()).not.toContain('Confirmar parada'), 5000);
    expect(screenText().match(/PRÓXIMA PARADA|PARADA \d/g)).toEqual(['PRÓXIMA PARADA']);
  }, 30_000);
});

describe('another route for the same trip', () => {
  it('a reroute is measured on the new route, not held at what the old one said', async () => {
    await openOnDirect(PICKUP);
    // Off the road, next to its end: the nearest point of the old route is there.
    const off: GeoPoint = { latitude: 23.1257, longitude: -82.3367 };
    await drive(off);
    await waitFor(() => expect(bar()).toBeGreaterThan(90), 5000);

    const reroute = [off, { latitude: 23.1257, longitude: -82.3597 }, DROPOFF];
    await answer(await take([]), reroute);
    await expectLeft(polylineLengthM(reroute), DIRECT_M);
    expect(bar()).toBeLessThan(20);
  }, 30_000);

  it('back online after a gap: no answer keeps the route, the next one sets the bar', async () => {
    await openOnDirect(between(PICKUP, NORTH, 0.2));
    const off: GeoPoint = { latitude: 23.1457, longitude: -82.3357 };
    await drive(off);
    // Offline: the request fails, and the old route is still the one drawn.
    await answer(await take([]), null);
    const wrong = bar();

    const back = between(NORTH, DROPOFF, 0.1);
    const offRoad = { latitude: back.latitude + 0.0005, longitude: back.longitude + 0.0005 };
    await drive(offRoad);
    const route = [offRoad, ...rest(DIRECT, back)];
    await answer(await take([]), route);
    await expectLeft(polylineLengthM(route), DIRECT_M);
    expect(bar()).toBeLessThan(wrong);
  }, 30_000);
});
