// TG-87: real screen, stores, ETA and progress hooks against fake Supabase.
// Only device adapters and external routing transports are replaced.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tripLeftGuessM, vehicleTripMinutes, type GeoPoint } from '@tricigo/utils';
import { rideService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

const PICKUP: GeoPoint = { latitude: 23.1352, longitude: -82.3599 }; // El Capitolio
// The driver, a few meters on: the routes measured from the driver start here.
const DRIVER_AT: GeoPoint = { latitude: 23.1353, longitude: -82.3598 };
// About 282 m from DRIVER_AT, along the first leg towards the Plaza.
const SMALL_MOVE: GeoPoint = { latitude: 23.13387, longitude: -82.36208 };
const PLAZA_REVOLUCION: GeoPoint = { latitude: 23.121, longitude: -82.3826 };
const PARQUE: GeoPoint = { latitude: 23.1370, longitude: -82.3590 };
const CATEDRAL: GeoPoint = { latitude: 23.1407, longitude: -82.3505 };
const UNIVERSIDAD: GeoPoint = { latitude: 23.1367, longitude: -82.3838 };
const DROPOFF: GeoPoint = { latitude: 23.143, longitude: -82.393 }; // Línea y G

// ── The fake router: a route is the straight lines through its points, and
// its length is theirs. Its minutes depend only on how many stops it goes
// through: 10 direct, 4 more per stop. The direct route answers late, as a
// slow network might: the screen must not keep it once the stops are known.
const router = vi.hoisted(() => ({
  calls: [] as Array<Array<{ lat: number; lng: number }>>,
  unavailable: false,
  lengthM: null as null | ((points: Array<{ lat: number; lng: number }>) => number),
  route(points: Array<{ lat: number; lng: number }>) {
    router.calls.push(points);
    if (router.unavailable) return null;
    return {
      coordinates: points.map((p) => [p.lat, p.lng] as [number, number]),
      distance_m: router.lengthM!(points),
      duration_s: (10 + 4 * (points.length - 2)) * 60,
    };
  },
}));
vi.mock('@tricigo/utils', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tricigo/utils')>();
  router.lengthM = (points) => points.slice(1).reduce(
    (m, p, i) => m + real.haversineDistance(
      { latitude: points[i]!.lat, longitude: points[i]!.lng },
      { latitude: p.lat, longitude: p.lng },
    ),
    0,
  );
  return {
    ...real,
    fetchRoute: async (from: { lat: number; lng: number }, to: { lat: number; lng: number }) => {
      // Recorded when asked, not when it answers: the calls stay in the order
      // the screen made them, whatever answers last.
      const route = router.route([from, to]);
      await new Promise((resolve) => setTimeout(resolve, 150));
      return route;
    },
    fetchMultiStopRoute: async (points: Array<{ lat: number; lng: number }>) => router.route(points),
  };
});

const driver = vi.hoisted(() => ({ current: null as GeoPoint | null, stale: false, listeners: new Set<() => void>() }));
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
      isStale: React.useSyncExternalStore(subscribe, () => driver.stale),
    }),
    useDriverPosition: () => driver.current,
  };
});
// No live route from the driver: the screen measures on the planned one.
vi.mock('@/hooks/useDriverToPickupRoute', () => ({
  useLiveDriverRoute: () => null,
  useDriverToPickupRoute: () => null,
}));

// Mapbox Directions: the stops it was asked to go through, and minutes to match.
const mapbox = vi.hoisted(() => ({
  calls: [] as Array<Array<{ lat: number; lng: number }>>,
  /** The vehicle each request asked minutes for (TG-107). */
  vehicles: [] as Array<string | undefined>,
  unavailable: false,
  failure: null as Promise<null> | null,
  hold: false,
  release: null as null | (() => void),
}));
vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async (_origin: unknown, _target: unknown, via: Array<{ lat: number; lng: number }> = [], vehicle?: string) => {
    mapbox.calls.push(via);
    mapbox.vehicles.push(vehicle);
    if (mapbox.failure) return mapbox.failure;
    if (mapbox.unavailable) return null;
    if (mapbox.hold && via.length) await new Promise<void>((resolve) => { mapbox.release = resolve; });
    return { durationMinutes: 10 + 4 * via.length, distanceKm: 4.4 + 1.1 * via.length, nextStopMinutes: via.length ? 3 : null };
  },
}));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { waypointLocations?: GeoPoint[]; waypointNumbers?: number[]; waypointStatuses?: string[] }) =>
    createElement('div', {
      'data-testid': 'ride-map',
      'data-stops': String(props.waypointLocations?.length ?? 0),
      'data-numbers': JSON.stringify(props.waypointNumbers),
      'data-statuses': JSON.stringify(props.waypointStatuses),
      'data-points': JSON.stringify(props.waypointLocations),
    }),
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;

const RIDE_ID = '44444444-4444-4444-8444-444444444444';

function ride(status: string) {
  return {
    id: RIDE_ID,
    customer_id: RIDER.id,
    driver_id: '55555555-5555-4555-8555-555555555555',
    service_type: 'triciclo_basico',
    status,
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    pickup_address: 'El Capitolio, Prado',
    dropoff_location: DROPOFF,
    dropoff_address: 'Línea y G, Vedado',
    estimated_fare_cup: 2329,
    estimated_distance_m: 5_500,
    // The booking's figure, shown until a route answers: none of the ones below.
    estimated_duration_s: 30 * 60,
    final_fare_cup: null,
    scheduled_at: null,
    is_scheduled: false,
    accepted_at: new Date().toISOString(),
    pickup_at: new Date().toISOString(),
    completed_at: null,
    canceled_at: null,
    share_token: null,
    created_at: new Date().toISOString(),
  };
}

function withDriver(status: string) {
  return {
    ...ride(status),
    driver_user_id: '66666666-6666-4666-8666-666666666666',
    driver_name: 'QA Triciclo',
    driver_avatar_url: null,
    driver_rating: 4.8,
    driver_phone: '+5350000002',
    driver_masked_phone: null,
    driver_total_rides: 9,
    vehicle_make: 'Triciclo',
    vehicle_model: 'Eléctrico',
    vehicle_color: 'Rojo',
    vehicle_plate: 'QA-0144',
    vehicle_photo_url: null,
    vehicle_year: 2024,
    vehicle_type: 'triciclo',
  };
}

/** A stop row as get_ride_waypoints_with_coords answers it: flat coordinates. */
function stopRow(n: number, address: string, at: GeoPoint, state: { arrived?: boolean; departed?: boolean } = {}) {
  const t = new Date().toISOString();
  return {
    id: `77777777-7777-4777-8777-77777777777${n}`,
    ride_id: RIDE_ID,
    address,
    sort_order: n,
    latitude: at.latitude,
    longitude: at.longitude,
    arrived_at: state.arrived || state.departed ? t : null,
    departed_at: state.departed ? t : null,
    created_at: t,
  };
}

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(() => backend.client.channel('test-stops'));
  router.calls.length = 0;
  router.unavailable = false;
  mapbox.calls.length = 0;
  mapbox.vehicles.length = 0;
  mapbox.unavailable = false;
  mapbox.failure = null;
  driver.listeners.clear();
  mapbox.hold = false;
  mapbox.release = null;
  driver.current = DRIVER_AT; // the trip just started
  driver.stale = false;
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => { vi.restoreAllMocks(); });

async function startTrip(stops: ReturnType<typeof stopRow>[]) {
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(stops));
  useRideStore.getState().setActiveRide(ride('in_progress') as never);
  useRideStore.getState().setRideWithDriver(withDriver('in_progress') as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}

async function moveDriver(position: GeoPoint) {
  await act(async () => {
    driver.current = position;
    driver.listeners.forEach((listener) => listener());
  });
}

function mapStops(): string | null {
  return document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-stops') ?? null;
}

const same = (a: { lat: number; lng: number }, b: GeoPoint) => a.lat === b.latitude && a.lng === b.longitude;

describe('the ride in progress with stops', { timeout: 30_000 }, () => {
  it('shows the first leg minutes and Mapbox distance through Parque Central, with its map pin', async () => {
    await startTrip([stopRow(1, 'Parque Central', PARQUE)]);
    await waitFor(() => expect(screenText()).toContain('Próxima parada: Parque Central'));
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    expect(screenText()).toContain('Llegas a la parada en ~3 min');
    expect(screenText()).toContain('~14 min');
    expect(screenText()).not.toContain('4.4 km restantes');
    expect(mapStops()).toBe('1');
    const map = document.querySelector('[data-testid="ride-map"]')!;
    expect(map.getAttribute('data-points')).toBe(JSON.stringify([PARQUE]));
    expect(map.getAttribute('data-numbers')).toBe('[1]');
    expect(map.getAttribute('data-statuses')).toBe('["current"]');
    expect(mapbox.calls.at(-1)).toEqual([{ lat: PARQUE.latitude, lng: PARQUE.longitude }]);
    // TG-107: the minutes are asked for the ride's own vehicle, the booking card's model.
    expect(mapbox.vehicles.length).toBeGreaterThan(0);
    expect(new Set(mapbox.vehicles)).toEqual(new Set(['triciclo_basico']));
  });

  // Cross-review of #1505 (R1): the next-stop minutes are measured from the driver's position,
  // so they hide while it is stale, like the trip estimates #1505 hides.
  it('hides the next-stop minutes while the driver position is stale, and keeps the stop name', async () => {
    await startTrip([stopRow(1, 'Parque Central', PARQUE)]);
    await waitFor(() => expect(screenText()).toContain('Llegas a la parada en ~3 min'));

    await act(async () => {
      driver.stale = true;
      driver.listeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(document.querySelector('[data-testid="next-stop-eta"]')).toBeNull());
    expect(screenText()).toContain('Próxima parada: Parque Central');

    await act(async () => {
      driver.stale = false;
      driver.listeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(screenText()).toContain('Llegas a la parada en ~3 min'));
  });

  it('skips a departed stop and keeps the original number of the next pin', async () => {
    await startTrip([
      stopRow(1, 'Plaza de la Catedral', CATEDRAL, { departed: true }),
      stopRow(2, 'Parque Central', PARQUE),
    ]);
    await waitFor(() => expect(screenText()).toContain('Próxima parada: Parque Central'));
    await waitFor(() => expect(screenText()).toContain('~14 min'));
    expect(mapStops()).toBe('1');
    expect(document.querySelector('[data-testid="ride-map"]')!.getAttribute('data-numbers')).toBe('[2]');
    expect(mapbox.calls.at(-1)).toEqual([{ lat: PARQUE.latitude, lng: PARQUE.longitude }]);
    const fromDriver = router.calls.filter((points) => same(points[0]!, DRIVER_AT));
    expect(fromDriver.at(-1)?.map((p) => [p.lat, p.lng])).toEqual([
      [DRIVER_AT.latitude, DRIVER_AT.longitude],
      [PARQUE.latitude, PARQUE.longitude],
      [DROPOFF.latitude, DROPOFF.longitude],
    ]);
  });

  it('counts all three stops in order and offers no fourth one', async () => {
    await startTrip([
      stopRow(3, 'Universidad de La Habana', UNIVERSIDAD),
      stopRow(1, 'Parque Central', PARQUE),
      stopRow(2, 'Plaza de la Revolución', PLAZA_REVOLUCION),
    ]);
    await waitFor(() => expect(mapStops()).toBe('3'));
    await waitFor(() => expect(screenText()).toContain('7.7 km restantes'));
    expect(screenText()).toContain('Próxima parada: Parque Central');
    expect(screenText()).toContain('~22 min');
    expect(screenText()).not.toContain('Agregar parada');
    expect(document.querySelector('[data-testid="ride-map"]')!.getAttribute('data-numbers')).toBe('[1,2,3]');
  });

  it('keeps an arrived stop until departure and shows under one minute', async () => {
    await startTrip([stopRow(1, 'Parque Central', PARQUE, { arrived: true })]);
    await waitFor(() => expect(screenText()).toContain('Próxima parada: Parque Central'));
    expect(screenText()).toContain('Llegas a la parada en menos de 1 min');
    expect(mapStops()).toBe('1');
    const map = document.querySelector('[data-testid="ride-map"]')!;
    expect(map.getAttribute('data-statuses')).toBe('["completed"]');
    await waitFor(() => expect(mapbox.calls.at(-1)).toEqual([]));
    await waitFor(() => expect(screenText()).toContain('4.4 km restantes'));
  });

  // The server says the driver reached the stop: that does not depend on the position.
  it('keeps "less than 1 min" at a stop already reached, even with a stale position', async () => {
    driver.stale = true;
    await startTrip([stopRow(1, 'Parque Central', PARQUE, { arrived: true })]);
    await waitFor(() => expect(screenText()).toContain('Próxima parada: Parque Central'));
    expect(screenText()).toContain('Llegas a la parada en menos de 1 min');
  });

  it('without Mapbox measures the polyline through the pending stop', async () => {
    mapbox.unavailable = true;
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    expect(screenText()).toContain('Próxima parada: Plaza de la Revolución');
    // TG-107: the guess to the stop goes at the triciclo's speed, like every figure here.
    expect(screenText()).toContain(`Llegas a la parada en ~${vehicleTripMinutes(tripLeftGuessM(DRIVER_AT, [], PLAZA_REVOLUCION), 'triciclo_basico')} min`);
  });

  it('without either route estimates the remaining kilometers through the stop', async () => {
    mapbox.unavailable = true;
    router.unavailable = true;
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('7.1 km restantes'));
    // TG-107: the guess to the stop goes at the triciclo's speed, like every figure here.
    expect(screenText()).toContain(`Llegas a la parada en ~${vehicleTripMinutes(tripLeftGuessM(DRIVER_AT, [], PLAZA_REVOLUCION), 'triciclo_basico')} min`);
    expect(mapStops()).toBe('1');
  });

  it('R1-01: after a valid Directions response, movement and a null response use the current route through the pending stop', async () => {
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    expect(screenText()).toContain('0%');

    let fail!: (value: null) => void;
    mapbox.failure = new Promise<null>((resolve) => { fail = resolve; });
    const callsBeforeMove = mapbox.calls.length;
    await act(async () => {
      driver.current = PLAZA_REVOLUCION;
      driver.listeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(mapbox.calls.length).toBeGreaterThan(callsBeforeMove));
    await act(async () => { fail(null); });
    await waitFor(() => expect(screenText()).toContain('2.7 km restantes'));
    expect(screenText()).toContain('51%');
    expect(screenText()).not.toContain('5.5 km restantes');

    // Going past the stop is not a departure mark: the route still returns
    // to it, rather than counting only the 1.3 km straight to the dropoff.
    mapbox.unavailable = true;
    mapbox.failure = null;
    await act(async () => {
      driver.current = { latitude: 23.132, longitude: -82.3878 };
      driver.listeners.forEach((listener) => listener());
    });
    await waitFor(() => expect(screenText()).toContain('4.4 km restantes'));
    expect(screenText()).toContain('Próxima parada: Plaza de la Revolución');
    expect(mapStops()).toBe('1');
    expect(mapbox.calls.at(-1)).toEqual([{ lat: PLAZA_REVOLUCION.latitude, lng: PLAZA_REVOLUCION.longitude }]);
  });

  it('R1-01: a movement under 300 m keeps the last Mapbox measure while the next request is held', async () => {
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    mapbox.hold = true;
    await moveDriver(SMALL_MOVE);
    await waitFor(() => expect(mapbox.release).not.toBeNull());

    expect(screenText()).toContain('5.5 km restantes');
    // TG-107: the 282 m covered along the line count, even while Mapbox's last figure is kept.
    expect(screenText()).toContain('5%');
    expect(screenText()).toContain('Llegas a la parada en ~3 min');
    expect(screenText()).not.toContain('5.2 km restantes');
    await act(async () => { mapbox.release!(); });
  });

  it('R1-01: a movement over 300 m uses the current route while the next request is held', async () => {
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    mapbox.hold = true;
    await moveDriver(PLAZA_REVOLUCION);
    await waitFor(() => expect(mapbox.release).not.toBeNull());

    await waitFor(() => expect(screenText()).toContain('2.7 km restantes'));
    expect(screenText()).toContain('51%');
    expect(mapStops()).toBe('1');
    await act(async () => { mapbox.release!(); });
  });

  it('R1-01: the latest null response discards a previous measure even within 300 m', async () => {
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    let fail!: (value: null) => void;
    mapbox.failure = new Promise<null>((resolve) => { fail = resolve; });
    const callsBeforeMove = mapbox.calls.length;
    await moveDriver(SMALL_MOVE);
    await waitFor(() => expect(mapbox.calls.length).toBeGreaterThan(callsBeforeMove));
    expect(screenText()).toContain('5.5 km restantes');

    await act(async () => { fail(null); });
    await waitFor(() => expect(screenText()).toContain('5.2 km restantes'));
    expect(screenText()).not.toContain('5.5 km restantes');
    expect(mapStops()).toBe('1');
  });

  it('R1-01: a measure older than 60 seconds loses authority on render while the next request is held', async () => {
    const realNow = Date.now.bind(Date);
    let elapsedMs = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + elapsedMs);
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'));
    mapbox.hold = true;
    await moveDriver(SMALL_MOVE);
    await waitFor(() => expect(mapbox.release).not.toBeNull());
    expect(screenText()).toContain('5.5 km restantes');

    elapsedMs = 60_001;
    // Same coordinates, a new location snapshot: re-render without another
    // Directions request, so the pending one cannot refresh the old measure.
    await moveDriver({ ...SMALL_MOVE });
    await waitFor(() => expect(screenText()).toContain('5.2 km restantes'));
    expect(screenText()).not.toContain('5.5 km restantes');
    await act(async () => { mapbox.release!(); });
  });

  it('departure on resume removes the next-stop copy and pin, even if an older route answers late', async () => {
    mapbox.hold = true;
    let stops = [stopRow(1, 'Parque Central', PARQUE)];
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(stops));
    useRideStore.getState().setActiveRide(ride('in_progress') as never);
    useRideStore.getState().setRideWithDriver(withDriver('in_progress') as never);
    await renderScreen(RideActiveView);
    await waitFor(() => expect(mapbox.release).not.toBeNull());
    expect(screenText()).toContain('Próxima parada: Parque Central');

    stops = [stopRow(1, 'Parque Central', PARQUE, { departed: true })];
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(mapStops()).toBe('0'));
    await waitFor(() => expect(screenText()).toContain('4.4 km restantes'));
    await act(async () => { mapbox.release!(); });
    expect(document.querySelector('[data-testid="next-stop-name"]')).toBeNull();
    expect(document.querySelector('[data-testid="next-stop-eta"]')).toBeNull();
    expect(screenText()).not.toContain('5.5 km restantes');
    expect(mapbox.calls.at(-1)).toEqual([]);
  });
});
