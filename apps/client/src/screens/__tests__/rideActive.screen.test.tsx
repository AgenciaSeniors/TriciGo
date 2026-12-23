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
import { asScreenText, flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { incidentService, rideService, trustedContactService } from '@tricigo/api';
import { Alert, Dimensions, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { tr } from '@tricigo/screen-test/i18n';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { MAP_ORNAMENT_STRIP, mapOrnamentsStrip, formatArrivalTime, haversineDistance, polylineLengthM, vehicleTripMinutes, type GeoPoint, type TripRoute } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { RideActiveView } from '@/components/RideActiveView';

installFakeLayout();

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
// `viaStop`: what it answers through a pending stop. A promise, so a test can hold it.
// null: it does not answer.
const mapbox = vi.hoisted(() => ({
  toPickupMin: 2,
  toDropoffMin: 12 as number | null,
  viaStop: async (): Promise<number | null> => null,
}));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: (props: { driverEtaMinutes?: number | null; routeProgress?: number | null; bottomOverlay?: number; height?: number }) =>
    createElement('div', {
      'data-testid': 'ride-map',
      // What the map keeps the Mapbox logo and "Recentrar" above (TG8-04).
      'data-bottom-overlay': String(props.bottomOverlay ?? 0),
      'data-height': String(props.height ?? 0),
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

// Mapbox supplies minutes here; dropoff distance is deliberately absent.
// The progress tests below control the polyline and the driver's movement.
// A fixed 4.6/9 km placeholder would now override their measured distances.
// TG-87 covers Directions distance with a complete response in rideActiveStops.
vi.mock('@/services/mapbox.service', () => ({
  getRouteETA: async (_origin: unknown, target: { lat: number; lng: number }, stops: unknown[] = []) => {
    const toPickup = Math.abs(target.lng - PICKUP.longitude) < 1e-9;
    if (stops.length > 0) {
      const minutes = await mapbox.viaStop();
      return minutes === null ? null : { durationMinutes: minutes };
    }
    if (toPickup) return { durationMinutes: mapbox.toPickupMin, distanceKm: 0.4 };
    return mapbox.toDropoffMin === null ? null : { durationMinutes: mapbox.toDropoffMin };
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
  mapbox.viaStop = async () => null;
  plannedRoute.value = null;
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

describe('rider SOS emergency failures (TG-103)', { timeout: 30_000 }, () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['report rejected', 'broadcast rejected', 'no contacts reached'] as const)(
    '%s: shows an emergency toast and still dials 106',
    async (failure) => {
      vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(
        () => backend.client.channel('sos-waypoints') as never,
      );
      const report = vi.spyOn(incidentService, 'createSOSReport').mockResolvedValue({} as never);
      const broadcast = vi.spyOn(trustedContactService, 'broadcastEmergency').mockResolvedValue({ contacts_notified: 1 } as never);
      const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
      if (failure === 'report rejected') report.mockRejectedValue(new Error('Report unavailable'));
      if (failure === 'broadcast rejected') broadcast.mockRejectedValue(new Error('Broadcast unavailable'));
      if (failure === 'no contacts reached') broadcast.mockResolvedValue({ contacts_notified: 0 } as never);

      await startAt('in_progress', point(1));
      await press(getButton(tr('ride.sos_activate', { ns: 'rider' })));
      const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2];
      const confirm = buttons?.find((button) => button.style === 'destructive');
      expect(confirm?.onPress).toBeTypeOf('function');
      await act(async () => { confirm!.onPress!(); });
      await flush();

      expect(report).toHaveBeenCalledTimes(1);
      expect(broadcast).toHaveBeenCalledTimes(1);
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
        type: 'emergency',
        text1: failure === 'report rejected'
          ? tr('errors.sos_report_failed', { ns: 'common' })
          : tr('ride.sos_contacts_not_reached', { ns: 'rider' }),
      }));
      expect(openURL).toHaveBeenCalledWith('tel:106');
    },
  );
});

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

  // TG8-04: the banner is as tall as its text (two lines at text scale 2): the map keeps
  // the logo and "Recentrar" above the height it really has, and drops it when it goes.
  it('the map keeps the logo above the banner it measured', async () => {
    await startAt('driver_en_route', point(0.1));
    await waitFor(() => expect(screenText()).toContain('Conductor cerca'), 3000);
    const banner = document.querySelector('[role="alert"]') as HTMLElement;
    const map = () => document.querySelector('[data-testid="ride-map"]')!.getAttribute('data-bottom-overlay');
    await act(async () => { await layoutView(banner, { y: 185, height: 135 }); });
    expect(map()).toBe('135');
    await act(async () => { await layoutView(banner, { y: 230, height: 90 }); });
    expect(map()).toBe('90');
  }, 15_000);

  // TG8-04 (round 2): on a 360 x 640 phone the map is 256 pt. A banner that does not leave
  // the logo's strip and "Recentrar" (14 + 44 pt) over the map goes in the flow under it.
  it.each([
    ['pickup', 'passenger'], ['dropoff', 'passenger'], ['dropoff', 'cargo'],
  ] as const)('the %s banner (%s) never pushes the logo or "Recentrar" off a 256 pt map', async (kind, mode) => {
    const realGet = Dimensions.get.bind(Dimensions);
    const dims = vi.spyOn(Dimensions, 'get').mockImplementation(((what: 'window' | 'screen') =>
      what === 'window' ? { width: 360, height: 640, scale: 2, fontScale: 2 } : realGet(what)) as never);
    if (kind === 'dropoff') mapbox.toDropoffMin = 1;
    const status = kind === 'pickup' ? 'driver_en_route' : 'in_progress';
    driver.current = kind === 'pickup' ? point(0.1) : point(9.8);
    useRideStore.getState().setActiveRide(ride(status, { ride_mode: mode }) as never);
    useRideStore.getState().setRideWithDriver(withDriver(status) as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    const mapEl = () => document.querySelector('[data-testid="ride-map"]')!;
    await waitFor(() => { if (!document.querySelector('[role="alert"]')) throw new Error('no banner'); }, 3000);
    const mapH = Number(mapEl().getAttribute('data-height'));
    expect(mapH).toBe(256);
    for (const h of [90, 135, 193, 241, 289]) {
      const banner = document.querySelector('[role="alert"]') as HTMLElement;
      await act(async () => { await layoutView(banner, { y: 0, height: h }); });
      const cover = Number(mapEl().getAttribute('data-bottom-overlay'));
      const over = mapEl().parentElement!.contains(document.querySelector('[role="alert"]'));
      // What covers the map's bottom leaves the strip and the recenter button on the map.
      const strip = mapOrnamentsStrip(cover);
      expect(strip.bottom).toBeGreaterThanOrEqual(0);
      expect(strip.top).toBeLessThanOrEqual(mapH);
      expect(14 + cover + 44).toBeLessThanOrEqual(mapH);
      // Over the map it is the cover; under it, the map has no cover.
      expect(cover).toBe(over ? h : 0);
      // TG8-C3-04: and the room under the SOS button (12 + 56 + 8 below the map's top at 16).
      expect(over).toBe(h + 58 + 60 <= mapH);
    }
    // Closed: nothing covers the map.
    await press(document.querySelector('[role="alert"]') as HTMLElement);
    await waitFor(() => expect(mapEl().getAttribute('data-bottom-overlay')).toBe('0'), 3000);
    dims.mockRestore();
  }, 20_000);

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

  // TG8-10: the "waiting for the driver" layer leaves the logo's strip at the map's bottom.
  it('the layer that waits for the driver leaves the ornaments uncovered', async () => {
    await startAt('accepted', null);
    const layer = await waitFor(() => {
      const el = document.querySelector('[data-testid="driver-position-wait"]') as HTMLElement | null;
      if (!el) throw new Error('no waiting layer');
      return el;
    }, 3000);
    expect(Number.parseFloat(getComputedStyle(layer).bottom)).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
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

describe('a stop added during the trip', () => {
  const STOP = { latitude: LAT + 0.0198, longitude: START_LNG + STEP * 5 };
  let stopRows: unknown[];
  let onStopsChanged: () => void;
  async function setStops(departedAt: string | null = null, location = STOP, arrivedAt = departedAt) {
    stopRows = [{ id: 'wp-1', address: 'Parada', sort_order: 1, ...location, arrived_at: arrivedAt, departed_at: departedAt }];
    await act(async () => {
      onStopsChanged();
      await Promise.resolve();
    });
  }
  beforeEach(() => {
    stopRows = [];
    vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(((_id: string, onInsert: () => void) => {
      onStopsChanged = onInsert;
      return { unsubscribe: () => {} };
    }) as never);
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json(stopRows));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('the minutes count it too, and never say the old figure next to the new distance', async () => {
    // Seen on 10-12: 38 % and 2.7 km became 3 % and 4.9 km, and the minutes stayed at 10.
    mapbox.toDropoffMin = 10;
    let answer!: (minutes: number) => void;
    mapbox.viaStop = () => new Promise((resolve) => { answer = resolve; });
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('Quedan ~10 min'), 3000);

    await setStops();
    // Asked, not answered yet: no figure is better than the one without the stop.
    // ("Quedan": the next-stop line can say "~10 min" for the stop itself.)
    await waitFor(() => expect(screenText()).not.toContain('Quedan ~10 min'), 3000);
    await act(async () => { answer(25); });
    await waitFor(() => expect(screenText()).toContain('Quedan ~25 min'), 3000);

    // The driver leaves the stop: straight to the dropoff again.
    mapbox.toDropoffMin = 6;
    await setStops(new Date().toISOString());
    await waitFor(() => expect(screenText()).toContain('Quedan ~6 min'), 3000);
  }, 20_000);

  it('when Mapbox does not answer, the other source counts the stop', async () => {
    mapbox.toDropoffMin = 10;
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('~10 min'), 3000);

    await setStops();
    // No service answers in this test: the guess through the stop, at the moto's speed (TG-107).
    const m = (haversineDistance(point(3), STOP) + haversineDistance(STOP, DROPOFF)) * 1.3;
    await waitFor(() => expect(screenText()).toContain(`Quedan ~${vehicleTripMinutes(m, 'moto_standard')} min`), 8000);
  }, 20_000);

  /** What the other source says with no service: the straight line as a road, at the moto's speed (TG-107). */
  const guess = (...points: GeoPoint[]) => {
    let m = 0;
    for (let i = 1; i < points.length; i++) m += haversineDistance(points[i - 1]!, points[i]!);
    return `Quedan ~${vehicleTripMinutes(m * 1.3, 'moto_standard')} min`;
  };

  it('left, and Mapbox does not answer: the minutes through the stop do not stay', async () => {
    mapbox.viaStop = async () => 25;
    await startAt('in_progress', point(3));
    await setStops();
    await waitFor(() => expect(screenText()).toContain('~25 min'), 3000);

    mapbox.toDropoffMin = null;
    await setStops(new Date().toISOString());
    await waitFor(() => expect(screenText()).toContain('YA PASÓ'), 3000);
    await waitFor(() => expect(screenText()).toContain(guess(point(3), DROPOFF)), 8000);
    expect(screenText()).not.toContain('~25 min');
  }, 20_000);

  it('nor do the minutes from before the stop was added come back', async () => {
    mapbox.toDropoffMin = 10;
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('~10 min'), 3000);

    // From here on Mapbox does not answer. The stop is added, and left near the dropoff.
    mapbox.toDropoffMin = null;
    await setStops();
    await waitFor(() => expect(screenText()).toContain(guess(point(3), STOP, DROPOFF)), 8000);
    await moveDriver(point(8));
    await setStops(new Date().toISOString());
    await waitFor(() => expect(screenText()).toContain(guess(point(8), DROPOFF)), 8000);
    expect(screenText()).not.toContain('~10 min');
  }, 25_000);

  it('the wait for the driver does not go through a stop booked with the ride', async () => {
    mapbox.viaStop = async () => 25;
    await startAt('driver_en_route', point(0.1));
    await setStops();
    await waitFor(() => expect(screenText()).toContain('Parada'), 3000);
    await moveDriver(point(0.08));
    await waitFor(() => expect(mapEta()).toBe('2'), 3000);
    expect(screenText()).not.toContain('25 min');
    expect(screenText()).not.toContain('incluida');
  }, 20_000);

  it('driven past and not marked: the minutes and the distance both go back to it, until the mark', async () => {
    // The stop is on the road, half way.
    const onTheWay = point(5);
    plannedRoute.value = { coordinates: PLANNED, distanceM: PLANNED_M, durationS: 12 * 60, stops: [onTheWay] };
    routing.live = false;
    mapbox.toDropoffMin = 6;
    mapbox.viaStop = async () => 25;
    await startAt('in_progress', point(3));
    await setStops(null, onTheWay);
    await waitFor(() => expect(screenText()).toContain('~25 min'), 3000);

    await moveDriver(onTheWay);
    await moveDriver(point(7));
    const back = (haversineDistance(point(7), onTheWay) * 1.3 + haversineDistance(onTheWay, DROPOFF)) / 1000;
    await waitFor(() => expect(screenText()).toContain(`${back.toFixed(1)} km restantes`), 3000);
    expect(screenText()).toContain('~25 min');
    expect(screenText()).toContain('Con la parada incluida');

    await setStops(null, onTheWay, new Date().toISOString());
    await waitFor(() => expect(screenText()).toContain('~6 min'), 3000);
    expect(screenText()).toContain('1.4 km restantes');
    expect(screenText()).not.toContain('incluida');
  }, 20_000);

  it.each([8, null])('marked from far: the minutes and the distance both leave it out (Mapbox: %s min)', async (mapboxMin) => {
    // The road known goes by the stop, 2 km off the way, and no other one answers.
    const road = [PLANNED[0]!, point(5), STOP, point(5), DROPOFF];
    plannedRoute.value = { coordinates: road, distanceM: polylineLengthM(road), durationS: 25 * 60, stops: [STOP] };
    routing.live = false;
    mapbox.toDropoffMin = mapboxMin;
    mapbox.viaStop = async () => 25;
    await startAt('in_progress', point(3));
    await setStops();
    await waitFor(() => expect(screenText()).toContain('~25 min'), 3000);
    await waitFor(() => expect(screenText()).toContain(`${(polylineLengthM([point(3), ...road.slice(1)]) / 1000).toFixed(1)} km restantes`), 3000);

    await setStops(null, STOP, new Date().toISOString());
    const km = (haversineDistance(point(3), DROPOFF) * 1.3) / 1000;
    await waitFor(() => expect(screenText()).toContain(`${km.toFixed(1)} km restantes`), 3000);
    await waitFor(() => expect(screenText()).toContain(mapboxMin ? `Quedan ~${mapboxMin} min` : `Quedan ~${vehicleTripMinutes(km * 1000, 'moto_standard')} min`), 8000);
    expect(screenText()).toContain('YA LLEGÓ');
    expect(screenText()).not.toContain('incluida');
  }, 20_000);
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
      json([{ id: 'wp-1', address: 'Parada', sort_order: 1, ...stop, arrived_at: null, departed_at: null }]),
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
// looks right, but the phone's UTC is an hour ahead of the server's. The times the
// rider sees follow the phone's clock (decided 2026-12-10); what only the server
// knows, such as how old the driver's position is, comes from the server.
describe('on a phone set an hour ahead (R9-04)', () => {
  const HOUR = 60 * 60_000;
  const serverNow = () => Date.now() - HOUR;

  beforeEach(() => {
    // An answer said the server's time: serverNowMs() has learnt the hour.
    noteServerDate(new Date(serverNow()).toUTCString(), Date.now());
  });
  afterEach(() => {
    resetServerClock();
  });

  // The driver's phone writes the date of each point; it may be an hour ahead as well. The server
  // says how old the position is (get_driver_position_v2, 00741).
  it.each([['on time', 0], ['an hour ahead too', HOUR]])(
    'with the driver %s, a position from a moment ago is not "Posición desactualizada"; one from two minutes ago is',
    async (_name, driverAhead) => {
      let ageMs = 5_000;
      driver.real = true;
      backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride('driver_en_route')]));
      backend.onPath('/rest/v1/rpc/get_driver_position_v2', () =>
        json([{
          ...point(3), heading: 0, speed: 0, age_s: ageMs / 1000,
          recorded_at: new Date(serverNow() - ageMs + driverAhead).toISOString(),
        }]));

      const recent = await startAt('driver_en_route', null);
      await waitFor(() => expect(screenText()).toContain('~2 min'), 5000);
      expect(screenText()).not.toContain('Posición desactualizada');
      await recent.unmount();

      ageMs = 120_000;
      await startAt('driver_en_route', null);
      await waitFor(() => expect(screenText()).toContain('Posición desactualizada'), 5000);
    },
    30_000,
  );

  it("the arrival time is the phone's, even with the server's clock an hour behind", async () => {
    mapbox.toDropoffMin = 9;
    await startAt('in_progress', point(3));
    await waitFor(() => expect(screenText()).toContain('~9 min'), 3000);
    const at = (ms: number) => [0, 1].map((late) => asScreenText(formatArrivalTime(9, new Date(ms - late * 60_000))));
    expect(at(Date.now()).some((time) => screenText().includes(time))).toBe(true);
    expect(at(serverNow()).some((time) => screenText().includes(time))).toBe(false);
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


// TG8-C3-04 (cross-review tg8-map-attribution-c3): with a 193 pt banner on a 256 pt map
// and a 24 pt status bar, "Recentrar" (right 14, 44 pt, 14 over the cover) landed on the
// SOS button (right 16, 56 pt, 12 under the status bar). The two never meet now.
describe('"Recentrar" and the SOS button', () => {
  it.each(['driver_en_route', 'in_progress'] as const)('never overlap with a tall banner (%s)', async (status) => {
    setSafeAreaInsets({ top: 24 });
    const realGet = Dimensions.get.bind(Dimensions);
    const dims = vi.spyOn(Dimensions, 'get').mockImplementation(((what: 'window' | 'screen') =>
      what === 'window' ? { width: 360, height: 640, scale: 2, fontScale: 2 } : realGet(what)) as never);
    if (status === 'in_progress') mapbox.toDropoffMin = 1;
    driver.current = status === 'driver_en_route' ? point(0.1) : point(9.8);
    useRideStore.getState().setActiveRide(ride(status) as never);
    useRideStore.getState().setRideWithDriver(withDriver(status) as never);
    useRideStore.getState().setFlowStep('active');
    await renderScreen(RideActiveView);
    const mapEl = () => document.querySelector('[data-testid="ride-map"]')!;
    await waitFor(() => { if (!document.querySelector('[role="alert"]')) throw new Error('no banner'); }, 3000);
    const box = document.querySelector('[data-testid="ride-map-box"]')!;
    const mapTop = 16;
    await act(async () => { await layoutView(box, { y: mapTop, height: 256 }); });
    const banner = document.querySelector('[role="alert"]') as HTMLElement;
    await act(async () => { await layoutView(banner, { y: 0, height: 193 }); });
    const mapH = Number(mapEl().getAttribute('data-height'));
    const cover = Number(mapEl().getAttribute('data-bottom-overlay'));
    // Both on the right edge: SOS x from W-72 to W-16, "Recentrar" from W-58 to W-14.
    const sos = { top: 24 + 12, bottom: 24 + 12 + 56 };
    const recenterBottom = mapTop + mapH - 14 - cover;
    const recenter = { top: recenterBottom - 44, bottom: recenterBottom };
    expect(recenter.top >= sos.bottom || recenter.bottom <= sos.top).toBe(true);
    // The strip for the logo stays on the map too.
    expect(mapH - cover).toBeGreaterThanOrEqual(44);
    dims.mockRestore();
    setSafeAreaInsets({ top: 0 });
  }, 20_000);
});
