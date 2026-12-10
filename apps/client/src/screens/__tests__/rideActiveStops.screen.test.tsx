// ============================================================
// The rider's ride in progress counts its stops (TG-87).
//
// Seen on the iOS simulator on 2026-12-06: El Capitolio → Parque Central (a
// stop) → Línea y G. The route through the stop is 5.5 km, and the ride in
// progress said "4.4 km restantes", as if it were direct. It did not name the
// stop nor put its pin on the map: the stops came from the server with flat
// coordinates and the screen read them from `location`, threw, and kept none.
//
// RideActiveView renders for real against a fake backend that answers the
// stops as the server's RPC does. What needs a device or the internet is
// replaced: the Mapbox map (a stub that says how many stops it got), the
// driver's position and the routing services (a fake router whose routes are
// the straight lines through their points). The stops below are real places
// off the direct line, so the route through them is clearly longer: El
// Capitolio → Línea y G is 3.5 km straight, through Plaza de la Revolución 5.5.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { logger, type GeoPoint } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

const PICKUP: GeoPoint = { latitude: 23.1352, longitude: -82.3599 }; // El Capitolio
// The driver, a few meters on: the routes measured from the driver start here.
const DRIVER_AT: GeoPoint = { latitude: 23.1353, longitude: -82.3598 };
const PLAZA_REVOLUCION: GeoPoint = { latitude: 23.121, longitude: -82.3826 };
const CATEDRAL: GeoPoint = { latitude: 23.1407, longitude: -82.3505 };
const UNIVERSIDAD: GeoPoint = { latitude: 23.1367, longitude: -82.3838 };
const DROPOFF: GeoPoint = { latitude: 23.143, longitude: -82.393 }; // Línea y G

// ── The fake router: a route is the straight lines through its points, and
// its length is theirs. Its minutes depend only on how many stops it goes
// through: 10 direct, 4 more per stop. The direct route answers late, as a
// slow network might: the screen must not keep it once the stops are known.
const router = vi.hoisted(() => ({
  calls: [] as Array<Array<{ lat: number; lng: number }>>,
  lengthM: null as null | ((points: Array<{ lat: number; lng: number }>) => number),
  route(points: Array<{ lat: number; lng: number }>) {
    router.calls.push(points);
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

const driver = vi.hoisted(() => ({ current: null as GeoPoint | null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: driver.current, isCached: false, cachedAt: null }),
  useDriverPosition: () => driver.current,
}));
// No live route from the driver: the screen measures on the planned one.
vi.mock('@/hooks/useDriverToPickupRoute', () => ({
  useLiveDriverRoute: () => null,
  useDriverToPickupRoute: () => null,
}));

// Mapbox Directions: the stops it was asked to go through, and minutes to match.
const mapbox = vi.hoisted(() => ({ calls: [] as Array<Array<{ lat: number; lng: number }>> }));
vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async (_origin: unknown, _target: unknown, via: Array<{ lat: number; lng: number }> = []) => {
    mapbox.calls.push(via);
    return { durationMinutes: 10 + 4 * via.length, distanceKm: 4.4 + 1.1 * via.length };
  },
}));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { waypointLocations?: GeoPoint[] }) =>
    createElement('div', {
      'data-testid': 'ride-map',
      'data-stops': String(props.waypointLocations?.length ?? 0),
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
  router.calls.length = 0;
  mapbox.calls.length = 0;
  driver.current = DRIVER_AT; // the trip just started
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function startTrip(stops: ReturnType<typeof stopRow>[]) {
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(stops));
  useRideStore.getState().setActiveRide(ride('in_progress') as never);
  useRideStore.getState().setRideWithDriver(withDriver('in_progress') as never);
  useRideStore.getState().setFlowStep('active');
  await renderScreen(RideActiveView);
}

function mapStops(): string | null {
  return document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-stops') ?? null;
}

const same = (a: { lat: number; lng: number }, b: GeoPoint) => a.lat === b.latitude && a.lng === b.longitude;

describe('the ride in progress with stops', () => {
  it('names the stop, puts it on the map and counts it in the distance and the minutes', async () => {
    await startTrip([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);

    await waitFor(() => expect(screenText()).toContain('Plaza de la Revolución'), 3000);
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(mapStops()).toBe('1');
    // Through the stop: 5.5 km and 14 min, not the direct 3.5 km and 10 min.
    await waitFor(() => expect(screenText()).toContain('5.5 km restantes'), 3000);
    await waitFor(() => expect(screenText()).toContain('~14 min'), 3000);
    expect(screenText()).not.toContain('3.5 km restantes');

    // The minutes to the dropoff were asked from the driver through the stop.
    const fromDriver = router.calls.filter((points) => same(points[0]!, DRIVER_AT));
    expect(fromDriver.at(-1)?.map((p) => [p.lat, p.lng])).toEqual([
      [DRIVER_AT.latitude, DRIVER_AT.longitude],
      [PLAZA_REVOLUCION.latitude, PLAZA_REVOLUCION.longitude],
      [DROPOFF.latitude, DROPOFF.longitude],
    ]);
    await waitFor(() => expect(mapbox.calls.at(-1)).toEqual([{ lat: PLAZA_REVOLUCION.latitude, lng: PLAZA_REVOLUCION.longitude }]), 3000);
  }, 15_000);

  it('with two stops and the first one done, the minutes count only the one still ahead', async () => {
    await startTrip([
      stopRow(1, 'Plaza de la Catedral, Empedrado', CATEDRAL, { departed: true }),
      stopRow(2, 'Plaza de la Revolución', PLAZA_REVOLUCION),
    ]);

    await waitFor(() => expect(screenText()).toContain('Plaza de la Revolución'), 3000);
    expect(screenText()).toContain('PARADA 1 · YA PASÓ');
    expect(screenText()).toContain('PRÓXIMA PARADA');
    expect(mapStops()).toBe('2');
    // One stop ahead: 14 min, not 18.
    await waitFor(() => expect(screenText()).toContain('~14 min'), 3000);
    await waitFor(() => expect(mapbox.calls.at(-1)).toEqual([{ lat: PLAZA_REVOLUCION.latitude, lng: PLAZA_REVOLUCION.longitude }]), 3000);
    const fromDriver = router.calls.filter((points) => same(points[0]!, DRIVER_AT));
    expect(fromDriver.at(-1)?.map((p) => [p.lat, p.lng])).toEqual([
      [DRIVER_AT.latitude, DRIVER_AT.longitude],
      [PLAZA_REVOLUCION.latitude, PLAZA_REVOLUCION.longitude],
      [DROPOFF.latitude, DROPOFF.longitude],
    ]);
  }, 15_000);

  it('with three stops, lists them all in order and counts them all', async () => {
    await startTrip([
      stopRow(1, 'Plaza de la Catedral, Empedrado', CATEDRAL),
      stopRow(2, 'Plaza de la Revolución', PLAZA_REVOLUCION),
      stopRow(3, 'Universidad de La Habana, Calle L', UNIVERSIDAD),
    ]);

    await waitFor(() => expect(screenText()).toContain('Universidad de La Habana, Calle L'), 3000);
    const text = screenText();
    expect(text.indexOf('Plaza de la Catedral')).toBeLessThan(text.indexOf('Plaza de la Revolución'));
    expect(text.indexOf('Plaza de la Revolución')).toBeLessThan(text.indexOf('Universidad de La Habana'));
    expect(mapStops()).toBe('3');
    // 8.0 km through the three stops; 10 + 3 × 4 min.
    await waitFor(() => expect(screenText()).toContain('8.0 km restantes'), 3000);
    await waitFor(() => expect(screenText()).toContain('~22 min'), 3000);
    // There is no room for a fourth stop.
    expect(screenText()).not.toContain('Agregar parada');
  }, 15_000);

  it('a stop without coordinates is left out, not every stop, and the failure is logged', async () => {
    const warn = vi.spyOn(logger, 'warn');
    const broken = { ...stopRow(1, 'Plaza de la Catedral, Empedrado', CATEDRAL), latitude: null, longitude: null };
    await startTrip([broken as never, stopRow(2, 'Plaza de la Revolución', PLAZA_REVOLUCION)]);

    await waitFor(() => expect(screenText()).toContain('Plaza de la Revolución'), 3000);
    expect(screenText()).not.toContain('Plaza de la Catedral');
    expect(mapStops()).toBe('1');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('stop'), expect.objectContaining({ rideId: RIDE_ID }));
    // The log names the ride, never the address.
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Catedral');
    warn.mockRestore();
  }, 15_000);

  it('a stop left while the app was away shows once it is back, and a late older answer does not undo it', async () => {
    // The first load answers late, with the stop still ahead.
    let releaseFirst: (value: Response) => void = () => {};
    let calls = 0;
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => {
      calls += 1;
      if (calls === 1) return new Promise<Response>((resolve) => { releaseFirst = resolve; });
      return json([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION, { departed: true })]);
    });
    useRideStore.getState().setActiveRide(ride('in_progress') as never);
    useRideStore.getState().setRideWithDriver(withDriver('in_progress') as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    await waitFor(() => expect(calls).toBe(1), 3000);

    // The app comes back to the foreground: the stops are asked again.
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('PARADA 1 · YA PASÓ'), 3000);

    // The first answer lands now, older: it is dropped.
    await act(async () => { releaseFirst(json([stopRow(1, 'Plaza de la Revolución', PLAZA_REVOLUCION)])); });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(screenText()).toContain('PARADA 1 · YA PASÓ');
    expect(screenText()).not.toContain('PRÓXIMA PARADA');
    // Nothing ahead: the minutes go straight to the dropoff.
    await waitFor(() => expect(mapbox.calls.at(-1)).toEqual([]), 3000);
  }, 15_000);
});

