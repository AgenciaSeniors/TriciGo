// ============================================================
// The rider's active ride says one thing per status (TG-71).
//
// Seen on 6-12 in a QA ride moved by SQL: "Tu conductor llegó" next to a
// "Conductor cerca · ~12 min" banner (with a car for a moto) and a 12 min
// bubble on the map; "Llegaste" and "Llegando" at the destination; a trip bar
// stuck at 0 % and "4.7 km restantes" after a kilometer; and the status title
// sliding under the Mensaje · Llamar · Seguridad bar.
//
// RideActiveView renders for real against a fake backend. What needs a device
// or the internet is replaced by something the test drives: the Mapbox map
// (a stub that shows the minutes it was given), the driver's position, the
// OSRM routes and the Mapbox ETA.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { asScreenText, flush, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { installServerClock } from '@tricigo/api';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { formatArrivalTime, haversineDistance, setClockSource, type GeoPoint, type TripRoute } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

// ── A straight trip east along one latitude in Havana: ~4.6 km, 11 points. ──
const LAT = 23.1357;
const START_LNG = -82.3597;
const STEP = 0.0045;
const point = (i: number): GeoPoint => ({ latitude: LAT, longitude: START_LNG + STEP * i });
const PLANNED: GeoPoint[] = Array.from({ length: 11 }, (_, i) => point(i));
const PLANNED_M = 4_606; // what the routing service would say for PLANNED
const PICKUP = PLANNED[0]!;
const DROPOFF = PLANNED[10]!;

// ── What the test drives. vi.hoisted: the mocks below read these. ──
const driver = vi.hoisted(() => ({
  current: null as GeoPoint | null,
  listeners: new Set<() => void>(),
  // The real hook, polling the fake backend. Set before rendering, never during a test.
  real: false,
}));
const mapbox = vi.hoisted(() => ({ toPickupMin: 2, toDropoffMin: 12 }));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { driverEtaMinutes?: number | null; routeProgress?: number | null }) =>
    createElement('div', {
      'data-testid': 'ride-map',
      'data-driver-eta': String(props.driverEtaMinutes ?? 'none'),
      // How much of the drawn route the map paints as travelled.
      'data-route-progress': String(props.routeProgress ?? 'none'),
    }),
}));

// Whether the routing services answer. Off: reopening a trip before (or
// without) any route, as on a bad connection.
// `live` off: only the planned route answers, no live route from the driver.
const routing = vi.hoisted(() => ({ available: true, live: true, none: { coordinates: null, distanceM: null, durationS: null, stops: [] } }));

vi.mock('@/hooks/useDriverPosition', async (importOriginal) => {
  const React = await import('react');
  const actual = await importOriginal<typeof import('@/hooks/useDriverPosition')>();
  const subscribe = (listener: () => void) => {
    driver.listeners.add(listener);
    return () => driver.listeners.delete(listener);
  };
  return {
    useDriverPositionWithCache: (rideId: string | null) => {
      // Without a ride the real hook does nothing.
      const polled = actual.useDriverPositionWithCache(driver.real ? rideId : null);
      const position = React.useSyncExternalStore(subscribe, () => driver.current);
      return driver.real ? polled : { position, isCached: false, cachedAt: null, isStale: false };
    },
    useDriverPosition: () => driver.current,
  };
});

// The planned route, as OSRM would answer for pickup → dropoff.
// One object, as the real hook keeps its route in state. Built on first use:
// the mock factory runs before this file's constants exist.
const plannedRoute = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/hooks/useRoutePolyline', () => ({
  useRoutePolyline: (pickup: GeoPoint | null, dropoff: GeoPoint | null) => {
    if (!pickup || !dropoff || !routing.available) return routing.none;
    plannedRoute.value ??= { coordinates: PLANNED, distanceM: PLANNED_M, durationS: 12 * 60, stops: [] };
    return plannedRoute.value;
  },
}));

// The live route during the trip starts at the driver, like the real one
// (refetched from the driver's position): the driver, then what is ahead. One
// route per position, as the real hook keeps its route in state. The real hooks
// run in rideActiveRoutes.screen.test.tsx.
const liveRoutes = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@/hooks/useDriverToPickupRoute', () => ({
  useLiveDriverRoute: (position: GeoPoint | null, _target: GeoPoint | null, enabled: boolean) => {
    if (!enabled || !position || !routing.available || !routing.live) return null;
    const key = `${position.latitude},${position.longitude}`;
    if (!liveRoutes.has(key)) {
      const ahead = PLANNED.filter((p) => p.longitude > position.longitude + 1e-9);
      liveRoutes.set(key, ahead.length ? { coordinates: [position, ...ahead], stops: [] } : null);
    }
    return liveRoutes.get(key) as TripRoute | null;
  },
  useDriverToPickupRoute: () => null,
}));

// Mapbox Directions: minutes to whichever end the screen asked for.
vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async (_origin: unknown, target: { lat: number; lng: number }) => {
    const toPickup = Math.abs(target.lng - PICKUP.longitude) < 1e-9;
    return toPickup
      ? { durationMinutes: mapbox.toPickupMin, distanceKm: 0.4 }
      : { durationMinutes: mapbox.toDropoffMin, distanceKm: 4.6 };
  },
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

function ride(status: string, overrides: Record<string, unknown> = {}) {
  return {
    id: RIDE_ID,
    customer_id: RIDER.id,
    driver_id: '55555555-5555-4555-8555-555555555555',
    service_type: 'moto_standard',
    status,
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: PICKUP,
    pickup_address: 'El Capitolio, Prado',
    dropoff_location: DROPOFF,
    dropoff_address: 'Hotel Nacional, Calle O',
    estimated_fare_cup: 1544,
    estimated_distance_m: PLANNED_M,
    estimated_duration_s: 12 * 60,
    final_fare_cup: null,
    actual_distance_m: null,
    actual_duration_s: null,
    scheduled_at: null,
    is_scheduled: false,
    accepted_at: new Date().toISOString(),
    driver_arrived_at: null,
    pickup_at: null,
    arrived_at_destination_at: null,
    completed_at: null,
    canceled_at: null,
    canceled_by: null,
    cancellation_reason: null,
    cancellation_reason_code: null,
    cancellation_fee_cup: 0,
    cancellation_fee_trc: 0,
    share_token: null,
    created_at: new Date().toISOString(),
    ...overrides,
  };
}

function withDriver(status: string) {
  return {
    ...ride(status),
    driver_user_id: '66666666-6666-4666-8666-666666666666',
    driver_name: 'QA Moto',
    driver_avatar_url: null,
    driver_rating: 4,
    driver_phone: '+5350000002',
    driver_masked_phone: null,
    driver_total_rides: 9,
    vehicle_make: 'Suzuki',
    vehicle_model: 'GN125',
    vehicle_color: 'Negro',
    vehicle_plate: 'QA-0141',
    vehicle_photo_url: null,
    vehicle_year: 2022,
    vehicle_type: 'moto',
  };
}

async function moveDriver(position: GeoPoint) {
  await act(async () => {
    driver.current = position;
    driver.listeners.forEach((listener) => listener());
  });
}

async function setStatus(status: string) {
  await act(async () => {
    useRideStore.getState().updateRideFromRealtime(ride(status) as never);
    useRideStore.getState().setRideWithDriver(withDriver(status) as never);
  });
}

function mapEta(): string | null {
  return document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-driver-eta') ?? null;
}

function mapRouteProgress(): string | null {
  return document.querySelector('[data-testid="ride-map"]')?.getAttribute('data-route-progress') ?? null;
}

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  driver.current = null;
  driver.real = false;
  driver.listeners.clear();
  routing.available = true;
  routing.live = true;
  mapbox.toPickupMin = 2;
  mapbox.toDropoffMin = 12;
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function startAt(status: string, position: GeoPoint | null) {
  driver.current = position;
  useRideStore.getState().setActiveRide(ride(status) as never);
  useRideStore.getState().setRideWithDriver(withDriver(status) as never);
  useRideStore.getState().setFlowStep('active');
  return renderScreen(RideActiveView);
}

describe('driver arriving and arrived at the pickup', () => {
  it('shows the nearby banner with the moto and one minute figure', async () => {
    // Two minutes away: the banner comes up with the driver's vehicle.
    await startAt('driver_en_route', point(0.1));
    await waitFor(() => expect(screenText()).toContain('Conductor cerca'), 3000);
    expect(document.querySelector('[data-testid="proximity-banner-vehicle-moto_standard"]')).not.toBeNull();
    expect(document.querySelector('[data-icon="Ionicons:car-outline"]')).toBeNull();
    // One figure: the banner's badge, the pill and the map agree, and the
    // banner's body carries no other.
    expect(screenText()).toContain('~2 min');
    expect(screenText()).toContain('0.4 km · 2 min');
    expect(screenText()).not.toContain('a ~2 minutos');
    expect(mapEta()).toBe('2');
  }, 15_000);

  // TG-150: the banner is up for about 15 s. Over the top of the screen it covered SOS, and a tap there
  // closed the banner instead; right under SOS it covered the driver, who is at the centre of the map.
  it('the nearby banner sits on the bottom edge of the map, away from SOS and from the driver', async () => {
    await startAt('driver_en_route', point(0.1));
    await waitFor(() => expect(screenText()).toContain('Conductor cerca'), 3000);

    // The whole area that takes the banner's taps, not only what is painted.
    const banner = document.querySelector('[role="alert"]') as HTMLElement;
    expect(banner.textContent).toContain('Conductor cerca');
    const map = banner.parentElement as HTMLElement;
    expect(map.querySelector('[data-testid="ride-map"]')).not.toBeNull();
    expect(map.querySelector('[aria-label="¿Activar SOS?"]')).toBeNull();
    expect(getComputedStyle(banner).bottom).toBe('0px');
    expect(['', 'auto']).toContain(getComputedStyle(banner).top);
  }, 15_000);

  it('drops the banner and every minute figure once the driver is at the pickup', async () => {
    await startAt('driver_en_route', point(0.1));
    await waitFor(() => expect(screenText()).toContain('Conductor cerca'), 3000);

    // The driver arrives (the ride is moved on before the banner times out).
    await setStatus('arrived_at_pickup');
    await waitFor(() => expect(screenText()).toContain('Tu conductor llegó'), 3000);
    // Let the Mapbox ETA, which now measures toward the dropoff, answer.
    await moveDriver(point(0.05));
    await waitFor(() => expect(mapEta()).toBe('none'), 3000);

    expect(screenText()).not.toContain('Conductor cerca');
    expect(screenText()).not.toMatch(/\b\d+ min\b/);
  }, 15_000);

  it('never shows the trip duration as the wait before the driver has a position', async () => {
    // No driver position yet: the only number around is the trip's 12 minutes.
    driver.current = null;
    useRideStore.getState().setActiveRide(ride('accepted') as never);
    useRideStore.getState().setRideWithDriver(withDriver('accepted') as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    await waitFor(() => expect(screenText()).toContain('¡Conductor asignado!'), 3000);

    expect(screenText()).not.toContain('Llega en ~12 min');
    expect(mapEta()).toBe('none');
  }, 15_000);
});

describe('during the trip', () => {
  it('moves the progress bar and the distance left with the driver', async () => {
    mapbox.toDropoffMin = 9;
    await startAt('in_progress', point(0));
    await waitFor(() => expect(screenText()).toContain('En viaje'), 3000);
    await waitFor(() => expect(screenText()).toContain('4.6 km restantes'), 3000);

    // Three tenths of the way: the live route is fetched again from there.
    await moveDriver(point(3));
    await waitFor(() => expect(screenText()).toContain('3.2 km restantes'), 3000);
    expect(screenText()).toContain('30%');

    await moveDriver(point(7));
    await waitFor(() => expect(screenText()).toContain('1.4 km restantes'), 3000);
    expect(screenText()).toContain('70%');
    // The minutes come from the Mapbox ETA to the dropoff, unscaled.
    expect(screenText()).toContain('~9 min');
  }, 15_000);

  it('says "Llegaste" at the destination, never "Llegando" next to it', async () => {
    mapbox.toDropoffMin = 1;
    await startAt('in_progress', point(9.8));
    // Close to the dropoff: the "Llegando a destino" banner comes up.
    await waitFor(() => expect(screenText()).toContain('Llegando a destino'), 3000);

    await setStatus('arrived_at_destination');
    await waitFor(() => expect(screenText()).toContain('Llegaste a tu destino'), 3000);
    expect(screenText()).toContain('100%');
    expect(screenText()).not.toContain('Llegando');
    expect(screenText()).not.toMatch(/~\d+ min/);
  }, 15_000);
});

describe('during the trip, as the review of #1390 found it', () => {
  it('paints none of a route fetched at the driver as travelled, though the bar says 30 %', async () => {
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('30%'), 3000);
    // The live route starts at the driver: all of it is still ahead (R2).
    await waitFor(() => expect(Number(mapRouteProgress())).toBeLessThan(0.01), 3000);
  }, 15_000);

  it('paints the travelled part of the planned route when that is the line drawn', async () => {
    // Only the planned route, pickup → dropoff: no live route from the driver yet.
    routing.live = false;
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('30%'), 3000);
    await waitFor(() => expect(Number(mapRouteProgress())).toBeCloseTo(0.3, 2), 3000);
  }, 15_000);

  it('measures the trip through a pending stop before any route answers', async () => {
    // Reopened on a bad connection: no route, one stop pending ~2 km north of
    // the line to the dropoff. The ride's own estimate goes through the stop.
    routing.available = false;
    const stop = { latitude: LAT + 0.0198, longitude: START_LNG + STEP * 5 };
    const viaStopM = Math.round(
      (haversineDistance(PICKUP, stop) + haversineDistance(stop, DROPOFF)) * 1.3,
    );
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () =>
      json([{ id: 'wp-1', address: 'Parada', sort_order: 1, location: stop, arrived_at: null, departed_at: null }]),
    );
    driver.current = PICKUP;
    useRideStore.getState().setActiveRide(ride('in_progress', { estimated_distance_m: viaStopM }) as never);
    useRideStore.getState().setRideWithDriver({ ...withDriver('in_progress'), estimated_distance_m: viaStopM } as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    const left = `${(viaStopM / 1000).toFixed(1)} km restantes`;
    // The stop comes from its own request after the first render.
    await waitFor(() => expect(screenText()).toContain(left), 8000);
    // At the pickup, nothing of the trip is behind (without the stop, the
    // straight line to the dropoff said 28 %).
    expect(screenText()).toContain('0%');
    expect(screenText()).not.toMatch(/[1-9]\d?%/);
  }, 20_000);
});

// Since 2026-11-01 many phones in Cuba are set an hour ahead by hand: the clock
// looks right, but the phone's UTC is an hour ahead of the server's.
describe('on a phone set an hour ahead (R9-04)', () => {
  const HOUR = 60 * 60_000;
  const serverNow = () => Date.now() - HOUR;

  beforeEach(() => {
    installServerClock(); // what app/_layout.tsx does at startup
    noteServerDate(new Date(serverNow()).toUTCString(), Date.now());
  });
  afterEach(() => {
    resetServerClock();
    setClockSource(null);
  });

  // The driver's phone writes the time of each point; it may be an hour ahead as well.
  it.each([['on time', 0], ['an hour ahead too', HOUR]])(
    'with the driver %s, a position from a moment ago is not "Posición desactualizada"; one from two minutes ago is',
    async (_name, driverAhead) => {
      let receivedMs = serverNow() - 5_000;
      const at = (ms: number) => new Date(ms).toISOString();
      driver.real = true;
      backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride('driver_en_route')]));
      backend.onPath('/rest/v1/rpc/get_driver_position', () =>
        json([{ ...point(3), heading: 0, speed: 0, recorded_at: at(receivedMs + driverAhead) }]));
      // The first read of received_at fails each time the ride opens.
      let reads = 0;
      backend.onPath('/rest/v1/ride_location_events', (req) => {
        reads += 1;
        return reads === 1
          ? json({ message: 'down' }, { status: 503 })
          : restRowsResponse(req, [{ recorded_at: at(receivedMs + driverAhead), received_at: at(receivedMs) }]);
      });

      const recent = await startAt('driver_en_route', null);
      await waitFor(() => expect(reads).toBe(2), 5000);
      await waitFor(() => expect(screenText()).toContain('~2 min'), 3000);
      await waitFor(() => expect(screenText()).not.toContain('Posición desactualizada'), 3000);
      await recent.unmount();

      receivedMs = serverNow() - 120_000;
      reads = 0;
      await startAt('driver_en_route', null);
      await waitFor(() => expect(screenText()).toContain('Posición desactualizada'), 5000);
      await waitFor(() => expect(reads).toBe(2), 5000);
      await flush();
      expect(screenText()).toContain('Posición desactualizada');
    },
    30_000,
  );

  it('the arrival time is the server\'s, not an hour later', async () => {
    mapbox.toDropoffMin = 9;
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('~9 min'), 3000);
    const at = (ms: number) => [0, 1].map((late) => asScreenText(formatArrivalTime(9, new Date(ms - late * 60_000))));
    expect(at(serverNow()).some((time) => screenText().includes(time))).toBe(true);
    expect(at(Date.now()).some((time) => screenText().includes(time))).toBe(false);
  }, 15_000);
});

describe('scrolling the panel', () => {
  it('keeps the status title pinned under the action bar, with a background', async () => {
    await startAt('accepted', point(0.5));
    await waitFor(() => expect(screenText()).toContain('¡Conductor asignado!'), 3000);

    const title = document.querySelector('[data-testid="ride-status-title"]') as HTMLElement;
    expect(title).not.toBeNull();
    expect(title.textContent).toContain('¡Conductor asignado!');
    // react-native-web renders a sticky header as position: sticky on the
    // child's wrapper; the title's own box is opaque.
    const wrapper = title.parentElement as HTMLElement;
    expect(getComputedStyle(wrapper).position).toBe('sticky');
    expect(getComputedStyle(title).backgroundColor).not.toBe('');
    expect(getComputedStyle(title).backgroundColor).not.toBe('rgba(0, 0, 0, 0)');
  }, 15_000);
});
