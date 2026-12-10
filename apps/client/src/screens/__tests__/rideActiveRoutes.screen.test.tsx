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
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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

const driver = vi.hoisted(() => ({ current: null as unknown, isCached: false, listeners: new Set<() => void>() }));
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
  RideMapView: (props: { routeCoordinates?: GeoPoint[] | null }) =>
    createElement('div', { 'data-testid': 'ride-map', 'data-route': JSON.stringify(props.routeCoordinates ?? null) }),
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
      isCached: driver.isCached,
      cachedAt: null,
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
  driver.isCached = false;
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

async function open(position: GeoPoint) {
  driver.current = position;
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver({ ...RIDE, driver_name: 'QA Auto', vehicle_type: 'auto' } as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}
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

describe('a stop nobody marked as left', () => {
  // The driver has to tap "Continuar" after a stop, and cannot without internet.
  const after = between(STOP, DROPOFF, 0.3);
  const offRoad: GeoPoint = { latitude: after.latitude + 0.002, longitude: after.longitude };
  const leftM = () => polylineLengthM([driver.current as GeoPoint, DROPOFF]);
  /** No answer for what was asked so far: the live route waits for one before asking again. */
  async function failAll() {
    while (requests.length > 0) await answer(requests.shift()!, null);
  }

  it('once the driver was there and went on, no route goes back to it', async () => {
    stopRows = [PENDING];
    await open(between(SOUTH, STOP, 0.5));
    await answer(await take([STOP]), VIA_STOP);
    await drive(STOP);
    await failAll();

    await drive(after);
    await failAll();
    await drive(between(STOP, DROPOFF, 0.31));
    await answer(await take([]), [driver.current as GeoPoint, DROPOFF]);
    await expectLeft(leftM(), VIA_STOP_M);

    // Another street: the route is asked again, and not through the stop.
    requests.length = 0;
    await drive(offRoad);
    await answer(await take([]), [offRoad, DROPOFF]);
    await waitFor(() => expect(kmLeft()).toBeCloseTo(leftM() / 1000, 1), 5000);
    expect(requests.some(asksFor([STOP]))).toBe(false);
    expect(screenText()).toContain('YA PASÓ');
  }, 30_000);

  /** A point this many meters east of the stop. */
  const east = (metres: number): GeoPoint => ({ latitude: STOP.latitude, longitude: STOP.longitude + metres / 102_250 });

  it('no position next to it and no mark: still to come until the driver marks it', async () => {
    // Before it and after it is not a visit: around the block gives the same two.
    stopRows = [PENDING];
    await open(east(-100));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    for (const metres of [100, 250, 400]) await drive(east(metres));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');

    await setStops([{ ...PENDING, arrived_at: new Date().toISOString(), departed_at: new Date().toISOString() }]);
    await waitFor(() => expect(screenText()).toContain('YA PASÓ'), 5000);
  }, 30_000);

  it('the arrival marked away from the pin: the driver is at the stop until going on', async () => {
    stopRows = [PENDING];
    await open(east(-400));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    await drive(east(-200));
    await setStops([{ ...PENDING, arrived_at: new Date().toISOString() }]);
    await drive(east(-210));
    expect(screenText()).not.toContain('YA PASÓ');

    // By the pin, and away from both.
    await drive(east(0));
    expect(screenText()).not.toContain('YA PASÓ');
    await drive(east(200));
    await waitFor(() => expect(screenText()).toContain('YA PASÓ'), 5000);
  }, 30_000);

  it('two stops 100 m apart, no marks and no routes: both are behind', async () => {
    stopRows = [PENDING, { id: 'wp-2', location: east(100), departed_at: null }];
    await open(east(-100));
    for (const metres of [0, 50, 100, 160, 200, 260, 400]) {
      await failAll();
      await drive(east(metres));
    }
    await waitFor(() => expect(screenText().match(/YA PASÓ/g)).toHaveLength(2), 5000);
    await failAll();
    await drive(east(600));
    await take([]);
    expect(requests.some((r) => r.points.length > 2)).toBe(false);
  }, 30_000);

  it('the app opened after the stop: the server says the driver had reached it', async () => {
    stopRows = [{ ...PENDING, arrived_at: new Date().toISOString() }];
    await open(after);
    await failAll();
    // First seen away from it: it is left once the driver is seen to go on.
    await drive(between(STOP, DROPOFF, 0.6));
    await waitFor(() => expect(screenText()).toContain('YA PASÓ'), 5000);
    await failAll();
    await drive(offRoad);
    await take([]);
    expect(requests.some(asksFor([STOP]))).toBe(false);
  }, 30_000);
});

describe('a stop the driver has not been to', () => {
  /** A point this many meters east and north of the pickup. */
  const m = (east: number, north: number): GeoPoint => ({
    latitude: PICKUP.latitude + north / 111_195,
    longitude: PICKUP.longitude + east / (111_195 * Math.cos((PICKUP.latitude * Math.PI) / 180)),
  });

  it('is still to come from the street the trip comes back on, one block away', async () => {
    // Out along one street, back along the next one, 80 m north (the review's case).
    const stop = m(500, 0);
    stopRows = [{ ...PENDING, location: stop }];
    await open(m(100, 0));
    await answer(await take([stop]), [PICKUP, stop, m(1000, 0), m(1000, 80), m(0, 80), DROPOFF]);
    await drive(m(200, 0));
    await drive(m(200, 80));
    await drive(m(450, 80));
    await drive(m(700, 80));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
  }, 30_000);

  it('is still to come when the driver turns into the next street before it (#1435 review CR1-01)', async () => {
    const stop = m(500, 0);
    stopRows = [{ ...PENDING, location: stop }];
    await open(m(430, 0));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    await drive(m(650, 80));
    await drive(m(900, 80));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
  }, 30_000);

  it('is still to come when it was added while the list was loading (CR1-02)', async () => {
    let answerStops!: () => void;
    const stop = m(500, 0);
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => new Promise((resolve) => {
      answerStops = () => resolve(json([{ id: 'wp-1', address: 'Parada', sort_order: 1, arrived_at: null, departed_at: null, ...stop }]));
    }));
    await open(m(400, 0));
    await act(async () => { answerStops(); });
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    await drive(m(600, 0));
    await drive(m(800, 0));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
  }, 30_000);

  it('is still to come when only a position kept from before the app was closed was there (CR1-03)', async () => {
    const stop = m(500, 0);
    stopRows = [{ ...PENDING, location: stop }];
    driver.isCached = true;
    await open(m(490, 0));
    await waitFor(() => expect(screenText()).toContain('PRÓXIMA PARADA'), 5000);
    driver.isCached = false;
    await drive(m(100, 0));
    await drive(m(150, 0));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
  }, 30_000);

  it('is still to come when the rider adds it where the driver already went by', async () => {
    const stop = between(PICKUP, NORTH, 0.3);
    await openOnDirect(between(PICKUP, NORTH, 0.6));
    await drive(between(PICKUP, NORTH, 0.7));
    await setStops([{ ...PENDING, location: stop }]);
    // The planned route through it has the driver further on than the stop.
    await answer(await take([stop]), [PICKUP, stop, NORTH, DROPOFF]);
    await drive(between(PICKUP, NORTH, 0.75));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
  }, 30_000);
});

describe('a stop added between two positions', () => {
  it('is still to come: the driver may have gone by before it was added', async () => {
    const place = between(PICKUP, NORTH, 0.5);
    await openOnDirect(between(PICKUP, NORTH, 0.45));
    await setStops([{ ...PENDING, location: place }]);
    await drive(between(PICKUP, NORTH, 0.55));
    await drive(between(PICKUP, NORTH, 0.65));
    await drive(between(PICKUP, NORTH, 0.75));
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(screenText()).not.toContain('YA PASÓ');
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
