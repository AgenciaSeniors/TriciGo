// ============================================================
// The driver's trip screen: one distance, one leg, nothing says «Llegaste»
// before the driver marked it, and the step's action always in view (TG-78).
//
// Found on 2026-12-06 (trip a13a8f6c, iOS simulator): «Llegaste al pasajero»
// at «Aceptado», 24 m from the pickup; «Destino en ~0 min» during the ride; a
// navigation banner still guiding to the pickup; at the destination four
// different distances, and a far-pin sheet frozen at «3361 m».
//
// These tests render the real DriverTripView with its real hooks (navigation,
// auto-navigation, the leg's measurement). What is fake: the backend, the
// routes (straight lines along one street, named after where they go) and the
// ride actions, which belong to other files and other tests.
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { Alert, Dimensions, Linking, Text } from 'react-native';
import { i18n } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import type { GeoPoint, NavigationRouteResult, NavigationStep } from '@tricigo/utils';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { advance, flush, getButton, getByText, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import * as serverClock from '@tricigo/api/serverClock';
import { tr } from '@tricigo/screen-test/i18n';
import { driverService } from '@tricigo/api';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { colors, midnightEmber } from '@tricigo/theme';
import { allClasses, compileNativewind, contrast, hex, paints, textColor } from './support/nativewindColors';

// Only the native map renderer is replaced. The screen, loading lifecycle and camera padding run.
const mapSignals = vi.hoisted(() => {
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  return {
    gate: { ready: true, error: null as string | null },
    retry: vi.fn(),
    fitBounds: vi.fn(),
    styleReady: undefined as (() => void) | undefined,
    frameReady: undefined as (() => void) | undefined,
    fail: undefined as ((error: { error: string; tileId?: object }) => void) | undefined,
    localizeLabels: undefined as { locale: string } | undefined,
  };
});
const sheetSignals = vi.hoisted(() => ({
  position: 399.28,
  move: undefined as ((position: number) => void) | undefined,
}));
vi.mock('@gorhom/bottom-sheet', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@gorhom/bottom-sheet')>();
  return { ...actual, useBottomSheet: () => ({
    ...actual.useBottomSheet(),
    animatedPosition: { get value() { return sheetSignals.position; } },
  }) };
});
// The native animation boundary supplies positions. The actual viewport component samples them
// and writes the measured height, so this covers the connection from sheet to camera.
vi.mock('react-native-reanimated', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    runOnJS: (fn: (value: number) => void) => fn,
    useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
    useAnimatedReaction: (prepare: () => number, react: (value: number, previous: number | null) => void) => {
      const previous = useRef<number | null>(null);
      useEffect(() => {
        const run = () => {
          const value = prepare();
          react(value, previous.current);
          previous.current = value;
        };
        sheetSignals.move = (position) => { sheetSignals.position = position; run(); };
        run();
        return () => { sheetSignals.move = undefined; };
      }, [prepare, react]);
    },
  };
});
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ...mapSignals.gate, retry: mapSignals.retry }) }));
vi.mock('@/lib/nativeMapbox', async () => {
  const { createElement, forwardRef, useImperativeHandle } = await import('react');
  const { View } = await import('react-native');
  const Plain = ({ children }: { children?: ReactNode }) => createElement(View, null, children);
  const MapView = ({ children, onDidFinishLoadingStyle, onDidFinishRenderingMapFully, onMapLoadingError, localizeLabels }: {
    children?: ReactNode;
    onDidFinishLoadingStyle?: () => void;
    onDidFinishRenderingMapFully?: () => void;
    onMapLoadingError?: (error: { error: string; tileId?: object }) => void;
    localizeLabels?: { locale: string };
  }) => {
    mapSignals.styleReady = onDidFinishLoadingStyle;
    mapSignals.frameReady = onDidFinishRenderingMapFully;
    mapSignals.fail = onMapLoadingError;
    mapSignals.localizeLabels = localizeLabels;
    return createElement(View, null, children);
  };
  const Camera = forwardRef<unknown, { padding?: object }>(function Camera({ padding }, ref) {
    useImperativeHandle(ref, () => ({ fitBounds: mapSignals.fitBounds, flyTo: vi.fn() }));
    return createElement(View, { testID: 'trip-map-camera', ...({ dataSet: { padding: JSON.stringify(padding) } } as object) });
  });
  return { loadNativeMapbox: () => ({
    setAccessToken: vi.fn(), setTelemetryEnabled: vi.fn(), MapView, Camera,
    ShapeSource: Plain, LineLayer: Plain, CircleLayer: Plain, SymbolLayer: Plain,
    BackgroundLayer: Plain, FillLayer: Plain, FillExtrusionLayer: Plain,
    MarkerView: Plain, PointAnnotation: Plain, Images: Plain,
  }) };
});

// Copies className into data-nw so a test can resolve NativeWind colours; nothing else changes.
vi.mock('react-native', async (orig) =>
  (await import('./support/nativewindColors')).classNameRecorder(await orig<Record<string, unknown>>()));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => undefined) }));
const network = vi.hoisted(() => ({ tell: [] as ((state: object) => void)[] }));
const signal = (is: boolean) => act(async () => network.tell.forEach((tell) => tell({ isConnected: is, isInternetReachable: is })));
vi.mock('@react-native-community/netinfo', () => ({
  default: {
    configure: vi.fn(), refresh: vi.fn(async () => ({})),
    addEventListener: (tell: (state: object) => void) => { network.tell.push(tell); return () => {}; },
    fetch: async () => ({ isConnected: true, isInternetReachable: true }),
  },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => {}),
  stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
// The passenger's live position is a realtime channel; the map shows it, this sheet does not.
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
// The map's polylines fetch routes of their own; the map test here looks at its stops.
const mapAsks = vi.hoisted(() => ({ live: false }));
vi.mock('@/hooks/useLiveDriverRoute', () => ({ useLiveDriverRoute: (_d: unknown, _t: unknown, enabled: boolean) => { mapAsks.live = enabled; return null; } }));
vi.mock('@/hooks/useRoutePolyline', () => ({ useRoutePolyline: () => null }));

const advanceStatus = vi.fn();
const dismissFarPinPrompt = vi.fn();
// The ride actions (advance, cancel) are useDriverRide's, tested on their own. Whether a
// step is being sent and the far-pin prompt stay the store's, so the sheet reacts to them
// as on the phone.
vi.mock('@/hooks/useDriverRide', async () => {
  const { useDriverRideStore: store } = await import('@/stores/ride.store');
  return {
    useDriverRideActions: () => ({
      advanceStatus: (...args: unknown[]) => advanceStatus(...args),
      cancelTrip: vi.fn(),
      isAdvancing: store((s) => s.isAdvancing),
      farPinPrompt: store((s) => s.farPinPrompt),
      dismissFarPinPrompt: () => dismissFarPinPrompt(),
    }),
  };
});

// Routes: a straight line along one street, named after the point it goes to. With
// routesAnswer off, every request fails, as Mapbox and OSRM do without network.
vi.mock('@tricigo/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/utils')>();
  return {
    ...actual,
    fetchNavigationRoute: async (
      from: { lat: number; lng: number },
      to: { lat: number; lng: number },
      waypoints: { lat: number; lng: number }[] = [],
    ) => (routesAnswer ? routeAlongStreet(from, to, waypoints) : null),
  };
});

import { MAP_ORNAMENT_ROW_WIDTH, haversineDistance } from '@tricigo/utils';
import { tripSheetSnapPoints } from '@/utils/tripSheet';
import Toast from 'react-native-toast-message';
import { rideService } from '@tricigo/api';
import { DriverTripView, useActiveTripMapData } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useLocationStore } from '@/stores/location.store';
import { RideMapView } from '@/components/RideMapView';
import { useTripSheetStore } from '@/stores/tripSheet.store';

const D = { ns: 'driver' };
// Shorter than the test's 5 s, so a screen that never gets there fails with what it shows.
const WAIT_MS = 3000;
const RIDE_ID = '00000000-0000-4000-8000-00000000a078';

// An east–west street at latitude 23.13. Meters per degree of longitude there, on the
// sphere haversineDistance uses.
const LAT = 23.13;
const M_PER_DEG = ((6_371_000 * Math.PI) / 180) * Math.cos((LAT * Math.PI) / 180);
const PICKUP: GeoPoint = { latitude: LAT, longitude: -82.38 };
const DROPOFF: GeoPoint = { latitude: LAT, longitude: -82.347 }; // ≈ 3.4 km east of the pickup
const westOf = (p: GeoPoint, meters: number): GeoPoint => ({ latitude: p.latitude, longitude: p.longitude - meters / M_PER_DEG });
// Meters per degree of latitude on the same sphere.
const northOf = (p: GeoPoint, meters: number): GeoPoint => ({ latitude: p.latitude + meters / ((6_371_000 * Math.PI) / 180), longitude: p.longitude });

const routeRequests: { to: GeoPoint; waypoints: GeoPoint[] }[] = [];
let routesAnswer = true;
let backend: FakeSupabase;
// The realtime handlers DriverTripView gives subscribeToWaypoints.
let waypointEvents: {
  insert: (row: Record<string, unknown>) => void;
  update: (row: Record<string, unknown>) => void;
} | null = null;

function routeAlongStreet(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  waypoints: { lat: number; lng: number }[],
): NavigationRouteResult {
  routeRequests.push({
    to: { latitude: to.lat, longitude: to.lng },
    waypoints: waypoints.map((w) => ({ latitude: w.lat, longitude: w.lng })),
  });
  const points = [from, ...waypoints, to];
  const coordinates: [number, number][] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    for (let k = 0; k < 10; k++) coordinates.push([a.lat + ((b.lat - a.lat) * k) / 10, a.lng + ((b.lng - a.lng) * k) / 10]);
  }
  coordinates.push([to.lat, to.lng]);
  let distance_m = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const [aLat, aLng] = coordinates[i - 1]!;
    const [bLat, bLng] = coordinates[i]!;
    distance_m += haversineDistance({ latitude: aLat, longitude: aLng }, { latitude: bLat, longitude: bLng });
  }
  const duration_s = distance_m / (25_000 / 3600);
  const street = Math.abs(to.lng - PICKUP.longitude) < 1e-7 ? 'Calle Recogida' : 'Calle Destino';
  const midIdx = Math.floor(coordinates.length / 2);
  const step = (partial: Partial<NavigationStep>): NavigationStep => ({
    distance_m: 0,
    duration_s: 0,
    name: '',
    maneuver_type: 'continue',
    maneuver_modifier: '',
    maneuver_location: coordinates[0]!,
    geometry: [],
    ...partial,
  });
  return {
    coordinates,
    distance_m,
    duration_s,
    steps: [
      step({
        name: street,
        maneuver_type: 'depart',
        distance_m: distance_m / 2,
        duration_s: duration_s / 2,
        maneuver_location: coordinates[0]!,
        geometry: coordinates.slice(0, midIdx + 1),
      }),
      step({
        name: street,
        maneuver_type: 'turn',
        maneuver_modifier: 'right',
        distance_m: distance_m / 2,
        duration_s: duration_s / 2,
        maneuver_location: coordinates[midIdx]!,
        geometry: coordinates.slice(midIdx),
      }),
      step({ maneuver_type: 'arrive', maneuver_location: [to.lat, to.lng], geometry: [[to.lat, to.lng]] }),
    ],
  };
}

function ride(status: Ride['status'], fields: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    customer_id: '00000000-0000-4000-8000-00000000c078',
    driver_id: 'drv-1',
    status,
    service_type: 'triciclo_basico',
    ride_mode: 'passenger',
    payment_method: 'cash',
    estimated_fare_cup: 2500,
    estimated_distance_m: 3400,
    pickup_location: PICKUP,
    dropoff_location: DROPOFF,
    pickup_address: 'Calle Recogida 1',
    dropoff_address: 'Calle Destino 2',
    pickup_notes: null,
    dropoff_notes: null,
    driver_gps_status: null,
    next_ride_id: null,
    scheduled_at: null,
    tip_amount: 0,
    ...fields,
  } as unknown as Ride;
}

async function setRide(status: Ride['status'], fields: Partial<Ride> = {}) {
  await act(async () => {
    useDriverRideStore.setState({ activeTrip: ride(status, fields) });
  });
  await flush();
}

async function moveDriverTo(p: GeoPoint) {
  await act(async () => {
    useLocationStore.setState({ latitude: p.latitude, longitude: p.longitude });
  });
  await flush();
}

function navBanner(): string | null {
  return document.querySelector('[data-testid="nav-banner"]')?.textContent ?? null;
}

/** «~N min · D» on the banner's right side, split. */
function bannerRemaining(): { minutes: number; distance: string } {
  const text = document.querySelector('[data-testid="nav-remaining"]')?.textContent ?? '';
  const m = /^~(\d+) min · (.+)$/.exec(text.trim());
  if (!m) throw new Error(`No remaining distance on the banner. Banner: «${navBanner()}»`);
  return { minutes: Number(m[1]), distance: m[2]! };
}

/** «1.2 km» → 1200, «599 m» → 599. */
function meters(text: string | null | undefined): number {
  const m = /^([\d.]+) (km|m)$/.exec((text ?? '').trim());
  if (!m) throw new Error(`Not a distance: «${text}»`);
  return Number(m[1]) * (m[2] === 'km' ? 1000 : 1);
}

function stepDistance(): string | null {
  return document.querySelector('[data-testid="nav-step-distance"]')?.textContent ?? null;
}

/**
 * react-native-web unmounts a modal that fades out when its CSS animation ends; jsdom
 * runs no animation, so the test ends it the way the browser would. The animated
 * element is an ancestor of the modal's content and only listens to its own event, so
 * each ancestor gets one. jsdom has no AnimationEvent, so React listens to the
 * webkit name; both are sent.
 */
async function endModalAnimations() {
  await act(async () => {
    document.querySelectorAll('[aria-modal="true"]').forEach((content) => {
      for (let el = content.parentElement; el && el !== document.body; el = el.parentElement) {
        for (const type of ['animationend', 'webkitAnimationEnd']) el.dispatchEvent(new Event(type, { bubbles: true }));
      }
    });
  });
}

function footerText(): string {
  return document.querySelector('[data-testid="sheet-footer"]')?.textContent ?? '';
}

/** The step's buttons, at full weight («primary») or stepped back («secondary»). */
function stepActions(): Element[] {
  return Array.from(document.querySelectorAll('[data-testid^="trip-step-action-"]'));
}

function stepAction(weight: 'primary' | 'secondary'): string | null {
  return document.querySelector(`[data-testid="trip-step-action-${weight}"]`)?.textContent ?? null;
}

/** The step button's own background, present when it is filled. */
function stepActionBackground(weight: 'primary' | 'secondary'): string {
  const el = document.querySelector(`[data-testid="trip-step-action-${weight}"]`) as HTMLElement | null;
  if (!el) throw new Error(`No ${weight} step action on screen`);
  return el.style.backgroundColor;
}

/** The wait box at the pickup: its rows, by name, so a test can see that none comes or goes. */
function waitRows(): Record<string, string> {
  const rows: Record<string, string> = {};
  document.querySelectorAll('[data-testid^="wait-row-"]').forEach((el) => {
    rows[el.getAttribute('data-testid')!.slice('wait-row-'.length)] = el.textContent ?? '';
  });
  return rows;
}

/** A passenger the backend knows, with a phone while the contact read answers. */
function serveRider(contact: { fails: boolean }) {
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride('driver_en_route')]));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', (req) =>
    restRowsResponse(req, [{ rider_name: 'Ana P.', rider_avatar_url: null, rider_rating: 4.8 }]));
  backend.onPath('/rest/v1/rpc/get_ride_contact_info', (req) => {
    if (contact.fails) throw new TypeError('Network request failed');
    return restRowsResponse(req, [{ rider_phone: '+5350000001', driver_phone: null }]);
  });
}

/** The map's stops, as the parent screen gets them: «current», «completed», «pending». */
function MapStops() {
  const { waypointStatuses } = useActiveTripMapData();
  return createElement(Text, { testID: 'map-stops' }, waypointStatuses.join(',') || 'none');
}

let mapLine: GeoPoint[] | null = null;
function MapLine() {
  mapLine = useActiveTripMapData().routeCoordinates;
  return null;
}

function mapStops(): string {
  return document.querySelector('[data-testid="map-stops"]')?.textContent ?? '';
}

const ARRIVED_AT = '2026-12-09T15:00:00.000Z';
const DEPARTED_AT = '2026-12-09T15:01:00.000Z';

/** A stop as the list (the RPC with numbers) gives it, 1.5 km before the destination. */
function listedStop(fields: { arrived_at?: string | null; departed_at?: string | null } = {}) {
  const at = westOf(DROPOFF, 1500);
  return {
    id: 'wp-1', ride_id: RIDE_ID, address: 'Parada uno', sort_order: 1,
    latitude: at.latitude, longitude: at.longitude, arrived_at: null, departed_at: null, ...fields,
  };
}

/** The same stop as realtime delivers it: the position as a geography the app cannot read. */
function eventStop(fields: { arrived_at?: string | null; departed_at?: string | null } = {}) {
  const { latitude: _lat, longitude: _lng, ...row } = listedStop(fields);
  return { ...row, location: '0101000020E6100000' };
}

/** From now on each read of the stops waits until the test answers it, in any order. */
function holdStopReads(): Array<(rows: unknown[]) => void> {
  const reads: Array<(rows: unknown[]) => void> = [];
  vi.spyOn(rideService, 'getRideWaypoints').mockImplementation(
    () => new Promise((resolve) => { reads.push(resolve as (rows: unknown[]) => void); }) as never,
  );
  return reads;
}

beforeEach(() => {
  mapSignals.gate = { ready: true, error: null };
  mapSignals.styleReady = undefined;
  mapSignals.frameReady = undefined;
  mapSignals.fail = undefined;
  mapSignals.localizeLabels = undefined;
  sheetSignals.position = 399.28;
  sheetSignals.move = undefined;
  useTripSheetStore.setState({ rideId: null, place: null });
  routeRequests.length = 0;
  routesAnswer = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // Waypoint changes arrive by realtime; a channel that is never joined opens no socket.
  // The handlers are kept so a test can deliver an event.
  waypointEvents = null;
  vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation((_rideId, onInsert, onUpdate) => {
    waypointEvents = { insert: onInsert, update: onUpdate };
    return backend.client.channel(`screen-test-waypoints-${Math.random()}`) as never;
  });
  vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([]);
  useDriverStore.setState({ profile: { id: 'drv-1', user_id: 'usr-1' } as never });
  useDriverRideStore.setState({ activeTrip: null, isAdvancing: false, farPinPrompt: null });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  resetServerClock();
});

describe('driver trip screen (TG-78)', { timeout: 30_000 }, () => {
  it('keeps the primary button brand orange through all five phases and preserves the phase dots', async () => {
    const phases = [
      ['accepted', 'action_en_route', 'step_accepted', PICKUP, midnightEmber.accent[500]],
      ['driver_en_route', 'action_arrived', 'step_en_route', PICKUP, midnightEmber.accent[500]],
      ['arrived_at_pickup', 'action_start', 'step_arrived', PICKUP, midnightEmber.accent[600]],
      ['in_progress', 'action_arrived_destination', 'step_in_progress', DROPOFF, midnightEmber.accent[700]],
      ['arrived_at_destination', 'action_finish', 'step_at_destination', DROPOFF, midnightEmber.state.success],
    ] as const;
    useLocationStore.setState({ ...westOf(PICKUP, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    const sample = document.createElement('div');

    for (const [status, action, step, target, dotColor] of phases) {
      await setRide(status);
      await moveDriverTo(westOf(target, 30));

      sample.style.backgroundColor = colors.brand.orange;
      expect(stepAction('primary'), status).toBe(tr(`trip.${action}`, D));
      expect(stepActionBackground('primary'), status).toBe(sample.style.backgroundColor);

      const button = getButton(tr(`trip.${action}`, D));
      const label = getByText(tr(`trip.${action}`, D));
      const nw = await compileNativewind(allClasses(button));
      for (const scheme of ['light', 'dark'] as const) {
        const background = paints(button, 'backgroundColor', nw, scheme)!.color;
        const foreground = textColor(label, nw, scheme)!.color;
        expect.soft(contrast(foreground, background), `${status} label in ${scheme}`).toBeGreaterThanOrEqual(4.5);
      }

      const rail = getByText(tr(`trip.${step}`, D)).previousElementSibling!;
      const activeDot = Array.from(rail.querySelectorAll<HTMLElement>('div')).find((dot) => dot.style.width === '24px');
      sample.style.backgroundColor = dotColor;
      expect(activeDot?.style.backgroundColor, status).toBe(sample.style.backgroundColor);
    }
  });

  it('2.5 km from the destination: arrival stays available in outline, becoming primary only within 100 m', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 2500), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress') });
    await renderScreen(DriverTripView);
    expect(stepActions()).toHaveLength(1);
    expect(stepAction('primary')).toBeNull();
    expect(stepAction('secondary')).toContain(tr('trip.action_arrived_destination', D));
    expect(stepActionBackground('secondary')).toBe('');
    expect(screenText()).not.toContain(tr('trip.finish_button', D));
    await press(getButton(tr('trip.action_arrived_destination', D)));
    expect(advanceStatus).toHaveBeenCalledTimes(1);

    await moveDriverTo(westOf(DROPOFF, 99));
    expect(stepAction('primary')).toContain(tr('trip.action_arrived_destination', D));
    // No scale animation can make the button wider than the footer's column.
    const button = document.querySelector('[data-testid="trip-step-action-primary"]') as HTMLElement;
    expect(button.parentElement?.style.transform ?? '').toBe('');
    await moveDriverTo(westOf(DROPOFF, 101));
    expect(stepAction('primary')).toBeNull();
    expect(stepActionBackground('secondary')).toBe('');
  });

  it('says how many people to pick up when it is more than one (TG-478)', async () => {
    useDriverRideStore.setState({ activeTrip: ride('accepted', { passenger_count: 3 }) });
    await renderScreen(DriverTripView);
    expect(screenText()).toContain('3 pasajeros');
    await setRide('accepted', { passenger_count: 1 });
    expect(screenText()).not.toContain('pasajeros');
  });

  it('without a driver position, arrival is available but never highlighted as nearby', async () => {
    useDriverRideStore.setState({ activeTrip: ride('in_progress') });
    await renderScreen(DriverTripView);
    expect(stepAction('primary')).toBeNull();
    expect(stepAction('secondary')).toContain(tr('trip.action_arrived_destination', D));
  });

  it('24 m from the pickup, just accepted: nothing says «llegaste», and «Voy en camino» is in the pinned footer', async () => {
    useLocationStore.setState({ ...westOf(PICKUP, 24), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Recogida'), WAIT_MS);

    expect(screenText()).not.toMatch(/llegaste/i);
    // The route's end is named by its leg: «Llegada al punto de recogida».
    expect(navBanner()).toContain(tr('nav.arrive_pickup', D));
    expect(footerText()).toContain(tr('trip.action_en_route', D));
    expect(getButton(tr('trip.action_en_route', D))).toBeTruthy();
  });

  it('heading to the pickup, the title and the banner show the same minutes and distance, live', async () => {
    useLocationStore.setState({ ...westOf(PICKUP, 1200), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('driver_en_route') });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Recogida'), WAIT_MS);

    const far = bannerRemaining();
    expect(far.distance).toBe('1.2 km');
    expect(screenText()).toContain(`${tr('trip.eta_driver_to_pickup', { ...D, minutes: far.minutes })} · ${far.distance}`);
    // Whole, in as many lines as it needs: at 360 wide it ended in «2.…», without the distance.
    const title = [...document.querySelectorAll<HTMLElement>('[dir="auto"]')].find((el) => el.textContent?.endsWith(` · ${far.distance}`));
    expect(title).toBeDefined();
    expect(getComputedStyle(title!).whiteSpace).not.toBe('nowrap');
    // The route turns halfway: ≈ 600 m are left of the first step.
    expect(meters(stepDistance())).toBeCloseTo(600, -1);

    await moveDriverTo(westOf(PICKUP, 900));
    const near = bannerRemaining();
    expect(meters(near.distance)).toBeCloseTo(900, -1);
    expect(screenText()).toContain(`${tr('trip.eta_driver_to_pickup', { ...D, minutes: near.minutes })} · ${near.distance}`);
    expect(meters(stepDistance())).toBeCloseTo(300, -1);
  });

  it('the ride starts where the pickup navigation was: the banner goes to the destination and the title never says ~0 min', async () => {
    useLocationStore.setState({ ...westOf(PICKUP, 24), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Recogida'), WAIT_MS);

    await setRide('arrived_at_pickup', { driver_arrived_at: new Date().toISOString() });
    // The arrival is marked: the pickup navigation is over.
    await waitFor(() => expect(navBanner()).toBeNull(), WAIT_MS);
    expect(screenText()).toContain(tr('trip.eta_driver_arrived', D));

    await setRide('in_progress', { driver_arrived_at: new Date().toISOString(), pickup_at: new Date().toISOString() });
    await waitFor(() => expect(navBanner()).toContain('Calle Destino'), WAIT_MS);
    expect(navBanner()).not.toContain('Calle Recogida');
    expect(routeRequests.at(-1)?.to).toEqual(DROPOFF);

    const trip = bannerRemaining();
    expect(trip.minutes).toBeGreaterThanOrEqual(1);
    expect(screenText()).toContain(`${tr('trip.eta_to_destination', { ...D, minutes: trip.minutes })} · ${trip.distance}`);
    expect(screenText()).not.toMatch(/~0 min/);
    expect(screenText()).not.toMatch(/llegaste/i);
  });

  it('30 m from the destination, before marking it: «Llegué al destino» is the one notice and the one main button', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain(tr('nav.arrive_dropoff', D)), WAIT_MS);

    expect(screenText()).not.toMatch(/llegaste/i);
    // TG-96 point 8: the finish banner said the same as the step's button, with a second
    // big orange button above it. During the ride the step itself takes the driver there.
    expect(screenText()).not.toContain(tr('trip.finish_banner_title', D));
    expect(screenText()).not.toContain(tr('trip.finish_button', D));
    expect(stepActions()).toHaveLength(1);
    expect(stepAction('primary')).toContain(tr('trip.action_arrived_destination', D));
    expect(stepActionBackground('primary')).not.toBe('');
  });

  it('once the arrival at the destination is marked: «Llegaste al destino», no navigation and no way to start one', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_destination', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await flush();

    // The title's copy has no locale entry: the screen shows its default.
    expect(screenText()).toContain('Llegaste al destino');
    expect(navBanner()).toBeNull();
    expect(routeRequests).toHaveLength(0);
    // The toolbar's «Maps» and «Guía» (defaults too) are gone: there is no point left to go to.
    expect(screenText()).not.toContain('Guía');
    expect(screenText()).not.toContain('Maps');
    expect(footerText()).toContain(tr('trip.action_finish', D));
  });

  it('the far-pin sheet shows the title\'s distance, follows the driver and closes near the pin', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 3361), heading: null });
    useDriverRideStore.setState({
      activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }),
      farPinPrompt: { distanceM: 3361 },
    });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Destino'), WAIT_MS);

    const first = bannerRemaining();
    expect(screenText()).toContain(tr('trip.far_pin_title', D));
    expect(screenText()).toContain(tr('trip.far_pin_body_distance', { ...D, distance: first.distance }));
    expect(screenText()).not.toContain('3361 m');

    await moveDriverTo(westOf(DROPOFF, 900));
    const closer = bannerRemaining();
    expect(meters(closer.distance)).toBeCloseTo(900, -1);
    expect(screenText()).toContain(tr('trip.far_pin_body_distance', { ...D, distance: closer.distance }));

    await moveDriverTo(westOf(DROPOFF, 60));
    await waitFor(() => expect(useDriverRideStore.getState().farPinPrompt).toBeNull(), WAIT_MS);
    await endModalAnimations();
    expect(screenText()).not.toContain(tr('trip.far_pin_title', D));
    // Closing by itself is not the driver canceling: nothing is logged as such.
    expect(dismissFarPinPrompt).not.toHaveBeenCalled();
  });

  it('beside a misplaced pin, with no route to recalculate, the far-pin sheet and the title still say how far it is', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 3361), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Destino'), WAIT_MS);

    // The real address is 800 m north of the pin, off the route, and no new route can be
    // fetched. «Llegué» there gets too_far_for_bypass, which opens the sheet.
    routesAnswer = false;
    await moveDriverTo(northOf(DROPOFF, 800));
    await act(async () => {
      useDriverRideStore.setState({ farPinPrompt: { distanceM: 800 } });
    });
    await flush();
    await waitFor(() => expect(screenText()).toContain(tr('trip.far_pin_title', D)), WAIT_MS);

    // The way back to the route counts: not «0 m», the projection on the route's end.
    const left = bannerRemaining();
    expect(meters(left.distance)).toBeGreaterThan(800);
    expect(screenText()).toContain(`${tr('trip.eta_to_destination', { ...D, minutes: left.minutes })} · ${left.distance}`);
    expect(screenText()).toContain(tr('trip.far_pin_body_distance', { ...D, distance: left.distance }));
    expect(screenText()).not.toContain(tr('trip.far_pin_body_distance', { ...D, distance: '0 m' }));
  });

  it('the far-pin sheet closes when the ride leaves in_progress', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 3361), heading: null });
    useDriverRideStore.setState({
      activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }),
      farPinPrompt: { distanceM: 3361 },
    });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(screenText()).toContain(tr('trip.far_pin_title', D)), WAIT_MS);

    await setRide('arrived_at_destination', { pickup_at: new Date().toISOString() });
    await waitFor(() => expect(useDriverRideStore.getState().farPinPrompt).toBeNull(), WAIT_MS);
    await endModalAnimations();
    expect(screenText()).not.toContain(tr('trip.far_pin_title', D));
    expect(dismissFarPinPrompt).not.toHaveBeenCalled();
  });

  it.each([
    ['without numbers', { latitude: Number.NaN, longitude: Number.NaN }],
    ['at 0,0', { latitude: 0, longitude: 0 }],
  ])('the far-pin sheet stays open when the GPS position is %s: nearness is not known', async (_name, broken) => {
    useLocationStore.setState({ ...westOf(DROPOFF, 3361), heading: null });
    useDriverRideStore.setState({
      activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }),
      farPinPrompt: { distanceM: 3361 },
    });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(screenText()).toContain(tr('trip.far_pin_title', D)), WAIT_MS);

    await act(async () => { useLocationStore.setState({ ...broken, heading: null }); });
    await flush();
    expect(useDriverRideStore.getState().farPinPrompt).not.toBeNull();
    expect(screenText()).toContain(tr('trip.far_pin_title', D));
  });

  it('the far-pin sheet stays open when the destination has no numbers: nearness is not known', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 3361), heading: null });
    useDriverRideStore.setState({
      activeTrip: ride('in_progress', {
        pickup_at: new Date().toISOString(),
        dropoff_location: { latitude: Number.NaN, longitude: DROPOFF.longitude },
      }),
      farPinPrompt: { distanceM: 3361 },
    });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(screenText()).toContain(tr('trip.far_pin_title', D)), WAIT_MS);
    await flush();
    expect(useDriverRideStore.getState().farPinPrompt).not.toBeNull();
  });

  it('the pinned action advances the ride once per tap, and waits while a step is being sent', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 1500), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    const label = tr('trip.action_arrived_destination', D);
    await waitFor(() => expect(footerText()).toContain(label), WAIT_MS);

    // Two quick taps send one step, with no arguments (no far-pin confirmation).
    await press(getButton(label));
    await press(getButton(label));
    expect(advanceStatus).toHaveBeenCalledTimes(1);
    expect(advanceStatus).toHaveBeenCalledWith();

    // While it is being sent, the pinned button follows the store: disabled, and a tap
    // after the one-second debounce does nothing.
    await act(async () => {
      useDriverRideStore.setState({ isAdvancing: true });
    });
    await flush();
    expect(isDisabled(getButton(label))).toBe(true);
    const later = Date.now() + 2000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await press(getButton(label));
    expect(advanceStatus).toHaveBeenCalledTimes(1);
  });

  it('a stop added during the ride arrives by realtime without numbers: its position comes from the list, never 0,0', async () => {
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toContain('Calle Destino'), WAIT_MS);

    // What realtime delivers: the row, with the position as a geography the app cannot read.
    const STOP = westOf(DROPOFF, 1500);
    const row = {
      id: 'wp-1', ride_id: RIDE_ID, address: 'Parada uno', sort_order: 1,
      location: '0101000020E6100000', arrived_at: null, departed_at: null,
    };
    const listed = { ...row, location: undefined, latitude: STOP.latitude, longitude: STOP.longitude };
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listed] as never);
    await act(async () => { waypointEvents!.insert(row); });
    await flush();

    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);
    // The trip route is threaded through the stop's real position.
    await waitFor(() => expect(routeRequests.at(-1)?.waypoints).toEqual([STOP]), WAIT_MS);
    for (const r of routeRequests) expect(r.waypoints).not.toContainEqual({ latitude: 0, longitude: 0 });
    expect(meters(bannerRemaining().distance)).toBeLessThan(10_000);

    // «Llegué a Parada 1» comes back as an update without numbers too, and this time the
    // list cannot be read (no network): the stop keeps the position it had.
    vi.spyOn(rideService, 'getRideWaypoints').mockRejectedValue(new Error('Network request failed'));
    const requestsBefore = routeRequests.length;
    await act(async () => { waypointEvents!.update({ ...row, arrived_at: new Date().toISOString() }); });
    await flush();
    await waitFor(() => expect(footerText()).toContain(tr('trip.depart_from_stop', { ...D, n: 1 })), WAIT_MS);
    for (const r of routeRequests.slice(requestsBefore)) expect(r.waypoints).toEqual([STOP]);
    expect(meters(bannerRemaining().distance)).toBeLessThan(10_000);
  });

  it('reads of the stops that answer out of order never bring a finished stop back', async () => {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop()] as never);
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);
    await waitFor(() => expect(routeRequests.at(-1)?.waypoints).toEqual([westOf(DROPOFF, 1500)]), WAIT_MS);

    // The arrival and the departure arrive by realtime, and each reads the list again.
    const reads = holdStopReads();
    await act(async () => { waypointEvents!.update(eventStop({ arrived_at: ARRIVED_AT })); });
    await act(async () => { waypointEvents!.update(eventStop({ arrived_at: ARRIVED_AT, departed_at: DEPARTED_AT })); });
    await flush();
    expect(reads).toHaveLength(2);

    // The newer read answers first; the older one, from before the departure, answers late.
    await act(async () => { reads[1]!([listedStop({ arrived_at: ARRIVED_AT, departed_at: DEPARTED_AT })]); });
    await flush();
    await act(async () => { reads[0]!([listedStop({ arrived_at: ARRIVED_AT })]); });
    await flush();

    expect(footerText()).not.toContain(tr('trip.arrive_at_stop', { ...D, n: 1 }));
    expect(footerText()).not.toContain(tr('trip.depart_from_stop', { ...D, n: 1 }));
    // The route goes on to the destination without the stop.
    await waitFor(() => expect(routeRequests.at(-1)?.waypoints).toEqual([]), WAIT_MS);
  });

  it('a read of the stops that started before «Llegué a Parada 1» does not undo the tap', async () => {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop()] as never);
    const arrive = vi.spyOn(rideService, 'arriveAtWaypoint').mockResolvedValue(undefined);
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);

    // Something touched the stop (its address, say): a read is on its way.
    const reads = holdStopReads();
    await act(async () => { waypointEvents!.update(eventStop()); });
    await flush();
    expect(reads).toHaveLength(1);

    await press(getButton(tr('trip.arrive_at_stop', { ...D, n: 1 })));
    expect(arrive).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(footerText()).toContain(tr('trip.depart_from_stop', { ...D, n: 1 })), WAIT_MS);

    // That read answers now, with the list as it was before the tap.
    await act(async () => { reads[0]!([listedStop()]); });
    await flush();
    expect(footerText()).toContain(tr('trip.depart_from_stop', { ...D, n: 1 }));
    expect(footerText()).not.toContain(tr('trip.arrive_at_stop', { ...D, n: 1 }));
  });

  it('a stop added during the ride, before its position is known, does not start the automatic arrival', async () => {
    const toast = vi.spyOn(Toast, 'show');
    const reads = holdStopReads();
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await act(async () => { reads[0]!([]); });
    await act(async () => { waypointEvents!.insert(eventStop()); });
    await flush();

    // The list has not answered: the stop is on screen without a position.
    expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 }));
    expect(toast).not.toHaveBeenCalledWith(expect.objectContaining({ text1: tr('trip.auto_arriving', D) }));
  });

  it('a finger down on «Llegué a Parada 1» while the arrival lands on its own does not send the departure', async () => {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop()] as never);
    const depart = vi.spyOn(rideService, 'departFromWaypoint').mockResolvedValue(undefined as never);
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);

    const button = getButton(tr('trip.arrive_at_stop', { ...D, n: 1 }));
    const mouse = (type: string) => new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'mousedown' ? 1 : 0 });
    await act(async () => { button.dispatchEvent(mouse('mousedown')); });
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop({ arrived_at: ARRIVED_AT })] as never);
    await act(async () => { waypointEvents!.update(eventStop({ arrived_at: ARRIVED_AT })); });
    await waitFor(() => expect(footerText()).toContain(tr('trip.depart_from_stop', { ...D, n: 1 })), WAIT_MS);

    // The finger lifts where it went down.
    await act(async () => {
      button.dispatchEvent(mouse('mouseup'));
      button.dispatchEvent(mouse('click'));
    });
    await flush();
    expect(depart).not.toHaveBeenCalled();

    // A tap on the new button is the departure.
    await press(getButton(tr('trip.depart_from_stop', { ...D, n: 1 })));
    expect(depart).toHaveBeenCalledTimes(1);
  });

  it('on the map too, an older read of the stops answering late does not bring a finished stop back', async () => {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop()] as never);
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(MapStops);
    await waitFor(() => expect(mapStops()).toBe('current'), WAIT_MS);

    const reads = holdStopReads();
    await act(async () => { waypointEvents!.update(eventStop({ arrived_at: ARRIVED_AT })); });
    await act(async () => { waypointEvents!.update(eventStop({ arrived_at: ARRIVED_AT, departed_at: DEPARTED_AT })); });
    await flush();
    expect(reads).toHaveLength(2);

    await act(async () => { reads[1]!([listedStop({ arrived_at: ARRIVED_AT, departed_at: DEPARTED_AT })]); });
    await flush();
    expect(mapStops()).toBe('completed');
    await act(async () => { reads[0]!([listedStop({ arrived_at: ARRIVED_AT })]); });
    await flush();
    expect(mapStops()).toBe('completed');
  });

  it('on the map, a stop whose position cannot be read waits for it instead of standing at 0,0', async () => {
    const { latitude: _lat, longitude: _lng, ...noNumbers } = listedStop();
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([noNumbers, { ...listedStop(), id: 'wp-2', sort_order: 2 }] as never);
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(MapStops);
    await waitFor(() => expect(mapStops()).toBe('current'), WAIT_MS);
  });

  it('heading to a stop: «Llegué a Parada 1» is the pinned action', async () => {
    const STOP: GeoPoint = westOf(DROPOFF, 1500);
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([
      {
        id: 'wp-1',
        address: 'Parada uno',
        sort_order: 1,
        latitude: STOP.latitude,
        longitude: STOP.longitude,
        arrived_at: null,
        departed_at: null,
      },
    ] as never);
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);

    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);
    expect(footerText()).not.toContain(tr('trip.action_arrived_destination', D));
  });
});

describe('driver map label language (TG-84)', () => {
  it('updates the mounted map when the app language changes', async () => {
    vi.useFakeTimers();
    await renderScreen(() => <RideMapView />);
    expect(mapSignals.localizeLabels).toEqual({ locale: 'es' });

    await act(async () => { await i18n.changeLanguage('en'); });
    expect(mapSignals.localizeLabels).toEqual({ locale: 'en' });
  });
});

/** The active-trip map and sheet are siblings, as on the home screen. */
function TripWithMap() {
  const trip = useDriverRideStore((s) => s.activeTrip);
  return <>
    <RideMapView height={800} rideStatus={trip?.status} pickupLocation={trip?.pickup_location} dropoffLocation={trip?.dropoff_location} />
    <DriverTripView key={trip?.id} />
  </>;
}

describe('driver trip map transition (TG-108)', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 1 });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('removes the cover 5 s after the style loads even if a full frame never arrives', async () => {
    vi.useFakeTimers();
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    expect(mapSignals.styleReady).toBeDefined();
    const cover = () => document.querySelector('[data-testid="trip-map-loading"]');
    await advance(6000);
    expect(cover()).not.toBeNull(); // No timeout before the style loads.
    await act(async () => { mapSignals.styleReady?.(); });
    await advance(4999);
    expect(cover()).not.toBeNull();
    await advance(1);
    expect(cover()).toBeNull();
    expect(footerText()).toContain(tr('trip.action_en_route', D));
  });

  it('asks again for a style that failed and waits for it with the step in view', async () => {
    vi.useFakeTimers();
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    const cover = () => document.querySelector('[data-testid="trip-map-loading"]')?.textContent;
    await act(async () => { mapSignals.fail?.({ error: 'Failed to load style' }); });
    expect(cover()).toContain(tr('trip.step_accepted', D));
    expect(cover()).toContain(tr('map.not_loading', D));
    expect(mapSignals.retry).not.toHaveBeenCalled();
    await advance(10_000);
    expect(mapSignals.retry).toHaveBeenCalledTimes(1);
    expect(cover()).toContain(tr('map.preparing', D));
    await act(async () => { mapSignals.styleReady?.(); });
    await advance(5000);
    expect(cover()).toBeUndefined();
  });

  it('cancels the previous trip timeout when the trip changes', async () => {
    vi.useFakeTimers();
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    await act(async () => { mapSignals.styleReady?.(); });
    await advance(4000);
    await setRide('accepted', { id: '00000000-0000-4000-8000-00000000b108' });
    await advance(1000);
    expect(document.querySelector('[data-testid="trip-map-loading"]')).not.toBeNull();
    await advance(4000);
    expect(document.querySelector('[data-testid="trip-map-loading"]')).toBeNull();
  });

  it('shows Accepted with loading during map preparation and until a full map frame, with the action still available', async () => {
    mapSignals.gate = { ready: false, error: null };
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    const cover = () => document.querySelector('[data-testid="trip-map-loading"]');
    expect(cover()?.textContent).toContain(tr('trip.step_accepted', D));
    expect(document.querySelector('[data-testid="trip-map-spinner"]')).not.toBeNull();
    expect(screenText()).not.toContain('LA HABANA');
    expect(footerText()).toContain(tr('trip.action_en_route', D));

    mapSignals.gate.ready = true;
    await setRide('accepted');
    await waitFor(() => expect(mapSignals.styleReady).toBeDefined(), 5000);
    await act(async () => { mapSignals.styleReady?.(); });
    // Style loaded is not the map ready: there may still be no tiles.
    expect(cover()).not.toBeNull();
    await act(async () => { mapSignals.frameReady?.(); });
    expect(cover()).toBeNull();
    expect(footerText()).toContain(tr('trip.action_en_route', D));
  });

  it('a tile that fails does not take the map away from a driver who is using it', async () => {
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    await waitFor(() => expect(mapSignals.frameReady).toBeDefined(), 5000);
    await act(async () => { mapSignals.frameReady?.(); });
    expect(document.querySelector('[data-testid="trip-map-loading"]')).toBeNull();
    // iOS reports each tile it could not get, also with the map on screen.
    await act(async () => { mapSignals.fail?.({ error: 'Failed to load tile', tileId: { x: 1, y: 2, z: 3 } }); });
    expect(document.querySelector('[data-testid="trip-map-loading"]')).toBeNull();
    expect(mapSignals.retry).not.toHaveBeenCalled();
    expect(footerText()).toContain(tr('trip.action_en_route', D));
  });

  it('offline preparation offers Retry and keeps the confirmed step and its action', async () => {
    vi.useFakeTimers();
    mapSignals.gate = { ready: false, error: 'no_network' };
    await signal(false);
    onTestFinished(() => signal(true));
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    await advance(2000); // A map saved on the phone comes in less: until then it is not said.
    expect(document.querySelector('[data-testid="trip-map-loading"]')?.textContent).toContain(tr('trip.step_accepted', D));
    await press(getButton(tr('common.retry', D)));
    expect(mapSignals.retry).toHaveBeenCalledTimes(1);
    expect(footerText()).toContain(tr('trip.action_en_route', D));
  });

  it('the camera follows the real sheet during a drag and at a content-sized snap, and ignores the old trip height', async () => {
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(TripWithMap);
    const padding = () => JSON.parse(document.querySelector('[data-testid="trip-map-camera"]')?.getAttribute('data-padding') ?? '{}');
    await waitFor(() => expect(document.querySelector('[data-testid="trip-map-camera"]')).not.toBeNull(), 5000);
    expect(padding()).toEqual({ paddingTop: 72, paddingRight: 24, paddingBottom: 260.72, paddingLeft: 24 });
    // Actual Y, relative to the container below the header and 96 px map reserve: a 504 px sheet.
    // This need not be one of the configured snap points.
    await act(async () => { sheetSignals.move?.(140); });
    await waitFor(() => expect(padding().paddingBottom).toBe(520), WAIT_MS);
    // Leave an update pending, then move to a new trip: the old sample must be dropped.
    await act(async () => { sheetSignals.move?.(0); });
    sheetSignals.position = 399.28;
    await setRide('accepted', { id: '00000000-0000-4000-8000-00000000b108' });
    await waitFor(() => expect(useTripSheetStore.getState().rideId).toBe('00000000-0000-4000-8000-00000000b108'), WAIT_MS);
    expect(padding().paddingBottom).toBeCloseTo(260.72);
  });

  it('the trip summary measures its own sheet: the camera and «Recentrar» stay above it (R3)', async () => {
    useLocationStore.setState({ latitude: 23.1357, longitude: -82.3666, heading: 0 });
    function TripWithMapNotFollowing() {
      const trip = useDriverRideStore((s) => s.activeTrip);
      return <>
        <RideMapView
          height={800}
          rideStatus={trip?.status}
          pickupLocation={trip?.pickup_location}
          dropoffLocation={trip?.dropoff_location}
          driverLocation={{ latitude: 23.1357, longitude: -82.3666 }}
          followMode={false}
          onRecenter={() => undefined}
        />
        <DriverTripView key={trip?.id} />
      </>;
    }
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_destination') });
    await renderScreen(TripWithMapNotFollowing);
    const padding = () => JSON.parse(document.querySelector('[data-testid="trip-map-camera"]')?.getAttribute('data-padding') ?? '{}');
    const recenterBottom = () => parseFloat(getButton(tr('map.recenter', D)).style.bottom);
    await waitFor(() => expect(document.querySelector('[data-testid="trip-map-camera"]')).not.toBeNull(), 5000);
    await act(async () => { mapSignals.frameReady?.(); }); // There is nothing to go back to without a map.
    expect(padding().paddingBottom).toBeCloseTo(260.72);
    // Like the trip sheet, the summary stops below the header and 96 px of map: 800 − 60 − 96 = 644 px
    // under it. It opens at 50 %: 322 px of sheet.
    sheetSignals.position = 322;
    await setRide('completed', { final_fare_cup: 4071, actual_distance_m: 5200, actual_duration_s: 900, tip_amount: 0 });
    await waitFor(() => expect(padding().paddingBottom).toBe(338), WAIT_MS);
    expect(recenterBottom()).toBeGreaterThanOrEqual(322 + 12);
    // Pulled up to 90 %, the camera and the button follow the summary.
    await act(async () => { sheetSignals.move?.(64.4); });
    await waitFor(() => expect(recenterBottom()).toBeCloseTo(579.6 + 12), WAIT_MS);
    // Fully up (v3 R1), the summary still leaves the map band: the camera's center stays above it.
    await act(async () => { sheetSignals.move?.(0); });
    await waitFor(() => expect(useTripSheetStore.getState().place).toEqual({ top: 800 - 644 }), WAIT_MS);
    const { paddingTop, paddingBottom } = padding();
    const cameraCenterY = (paddingTop + (800 - paddingBottom)) / 2;
    expect(cameraCenterY).toBeLessThan(800 - 644);
    expect(recenterBottom()).toBe(644 + 12);
  });
});

// ============================================================
// From TG-108 (Lucía's branch), as Eduardo decided on 2026-12-12: one notice and one
// main button per step, the sheet under the header, «Llamar» that stays, and a wait
// box that comes with the step. The TG-96 points are the iOS simulator test of 6/12.
// ============================================================
describe('driver trip screen: one notice and one main button per step (TG-96, TG-108)', { timeout: 30_000 }, () => {
  function callButtons(): number {
    return document.querySelectorAll(`[aria-label="${tr('trip.call_passenger', D)}"]`).length;
  }

  it.each([
    { service: 'moto_standard', free: 5, left: '02:48' },
    { service: 'triciclo_basico', free: 3, left: '00:48' },
  ] as const)('the first confirmed arrival shows the wait and remaining free time for $service, with the arrival band rate', async ({ service, free, left }) => {
    // A Tuesday at 10:02:12 in Cuba. The server saved arrival on the first tap at 10:00.
    vi.spyOn(serverClock, 'serverNowMs').mockReturnValue(Date.parse('2026-12-08T14:02:12.000Z'));
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ free_wait_minutes: free, per_wait_minute_rate_cup: 12 }]));
    backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [
      { per_wait_minute_rate_cup: 79, time_window_start: '06:00:00', time_window_end: '18:00:00', day_of_week: [2] },
    ]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('driver_en_route', { service_type: service }) });
    advanceStatus.mockImplementationOnce(() => {
      // The status answer precedes the read of the full row, as on the server.
      useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { service_type: service, driver_arrived_at: null }) });
    });
    await renderScreen(DriverTripView);
    expect(document.querySelector('[data-testid="trip-wait-timer"]')).toBeNull();
    await press(getButton(tr('trip.action_arrived', D)));
    expect(waitRows().status).toBe(tr('trip.wait_starting', D));

    // A late row shows the first arrival, never a new timer from a second tap.
    await setRide('arrived_at_pickup', { service_type: service, driver_arrived_at: '2026-12-08T14:00:00.000Z' });
    await waitFor(() => expect(waitRows().rule).toBe('Después: 79 CUP/min, hasta 20 min'), WAIT_MS);
    expect(waitRows().time).toBe('02:12');
    expect(waitRows().status).toBe(tr('trip.wait_free_left', { ...D, time: left }));
    expect(advanceStatus).toHaveBeenCalledTimes(1);
    expect(footerText()).toContain(tr('trip.action_start', D));
  });

  it('the wait rate comes from the band the server uses when bands overlap, whatever order they arrive in (00780)', async () => {
    // A Tuesday at 10:02:12 in Cuba. An all-day band arrives first; the server (_wait_charge_for,
    // 00780) tries bands for certain days first, then windows, as orderPricingRules does.
    vi.spyOn(serverClock, 'serverNowMs').mockReturnValue(Date.parse('2026-12-08T14:02:12.000Z'));
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ free_wait_minutes: 5, per_wait_minute_rate_cup: 12 }]));
    backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [
      { id: 'a0000000-0000-4000-8000-000000000001', derived_from: null, per_wait_minute_rate_cup: 50, time_window_start: null, time_window_end: null, day_of_week: null },
      { id: 'b0000000-0000-4000-8000-000000000002', derived_from: null, per_wait_minute_rate_cup: 79, time_window_start: '06:00:00', time_window_end: '18:00:00', day_of_week: [2] },
    ]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { service_type: 'moto_standard', driver_arrived_at: '2026-12-08T14:00:00.000Z' }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitRows().rule).toBe('Después: 79 CUP/min, hasta 20 min'), WAIT_MS);
  });

  it('an earlier step, at the destination: «Ya terminé el viaje» leads and the step\'s button steps back', async () => {
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(screenText()).toContain(tr('trip.finish_banner_title', D)), WAIT_MS);

    expect(stepActions()).toHaveLength(1);
    expect(stepAction('secondary')).toContain(tr('trip.action_en_route', D));
    expect(stepAction('primary')).toBeNull();
    // Outlined: not a second orange button under the banner's.
    expect(stepActionBackground('secondary')).toBe('');
  });

  it('during the ride with a stop still to make, at the destination: «Ya terminé el viaje» stays', async () => {
    vi.spyOn(rideService, 'getRideWaypoints').mockResolvedValue([listedStop()] as never);
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(footerText()).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 })), WAIT_MS);

    expect(screenText()).toContain(tr('trip.finish_banner_title', D));
    expect(stepActions()).toHaveLength(1);
    expect(stepAction('secondary')).toContain(tr('trip.arrive_at_stop', { ...D, n: 1 }));
  });

  it('the sheet stops under the floating header when it is pulled up (point 12)', async () => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 1 });
    useLocationStore.setState({ ...westOf(PICKUP, 1200), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('driver_en_route') });
    await renderScreen(DriverTripView);
    await flush();

    // No safe-area inset: the 60 px header plus 96 px of visible map limit even dynamic snaps.
    const sheet = document.querySelector('[data-testid="bottom-sheet"]');
    expect(sheet?.getAttribute('data-top-inset')).toBe('156');
    // The heights are the ones for this screen: the lowest in pixels, never less than the handle
    // and the pinned action (tripSheet.test.ts has the 3-button navigation case).
    expect(JSON.parse(sheet?.getAttribute('data-snap-points') ?? '[]'))
      .toEqual(tripSheetSnapPoints({ windowH: Dimensions.get('window').height, topInset: 60, bottomInset: 0 }));
  });

  it('«Llamar» stays when a later read of the phone fails (point 11)', async () => {
    const contact = { fails: false };
    serveRider(contact);
    useLocationStore.setState({ ...westOf(PICKUP, 200), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted') });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(callButtons()).toBeGreaterThan(0), WAIT_MS);
    const shown = callButtons();
    const contactReads = () => backend.requests.filter((r) => r.path.includes('get_ride_contact_info')).length;
    // Each step reloads the passenger, and each contact read now fails. Returning to the same
    // screen mid-step must also keep the phone rather than make «Llamar» disappear.
    contact.fails = true;
    for (const status of ['driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination'] as const) {
      const before = contactReads();
      await setRide(status, { driver_arrived_at: new Date().toISOString() });
      await waitFor(() => expect(contactReads()).toBeGreaterThan(before), WAIT_MS);
      await flush();
      expect(callButtons()).toBe(shown);
      const beforeFocus = contactReads();
      await act(async () => { refocusScreens(); });
      await waitFor(() => expect(contactReads()).toBeGreaterThan(beforeFocus), WAIT_MS);
      expect(callButtons()).toBe(shown);
    }
  });

  it('the wait box comes with the step, before driver_arrived_at, and keeps its rows when the count starts (point 13)', async () => {
    // The service has a wait rate (00660 falls back to it without a pricing band); nothing else is set.
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_wait_minute_rate_cup: 79 }]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: null }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_starting', D)), WAIT_MS);
    const rows = Object.keys(waitRows()).sort();
    expect(rows).toEqual(['rule', 'status', 'time']);

    // The answer to «Llegué» carries the status; driver_arrived_at comes with the next read.
    await setRide('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 60_000).toISOString() });
    await waitFor(() => expect(waitRows().time).toMatch(/^01:0\d$/), WAIT_MS);
    expect(Object.keys(waitRows()).sort()).toEqual(rows);
    // No free minutes nor cap set here: the server's defaults, 5 free and 20 charged.
    expect(waitRows().rule).toBe(tr('trip.wait_then_charged', { ...D, max: 20, rate: '79 CUP' }));

    // Past the five free minutes: still the same rows.
    await setRide('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 7 * 60_000 - 5_000).toISOString() });
    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 2 })), WAIT_MS);
    expect(Object.keys(waitRows()).sort()).toEqual(rows);
  });

  // TG-102: the trip screen passes how the passenger pays to the wait box and to "¿Terminaste el viaje?".
  // TG-109: the question says the three figures: in cash, the agreed price is what to collect.
  it.each([['tricicoin', '79 TriciCoin', 'net', '~2,125 TriciCoin'], ['cash', '79 CUP', 'cash', '~2,500 CUP']])(
    'paid with %s: the wait says %s a minute and the question at the end leads with %s, %s', async (payment_method, rate, figure, amount) => {
      backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_wait_minute_rate_cup: 79 }]));
      const paid = { payment_method, estimated_fare_cup: 2500 } as Partial<Ride>;
      useLocationStore.setState({ ...PICKUP, heading: null });
      useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { ...paid, driver_arrived_at: new Date(Date.now() - 60_000).toISOString() }) });
      await renderScreen(DriverTripView);
      await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_then_charged', { ...D, max: 20, rate })), WAIT_MS);

      useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
      await setRide('in_progress', { ...paid, pickup_at: new Date().toISOString() });
      await waitFor(() => expect(getButton(tr('trip.cancel_trip', D))).toBeTruthy(), WAIT_MS);
      await press(getButton(tr('trip.cancel_trip', D)));
      await waitFor(() => expect(document.querySelector('[data-testid="finish-payment"]')).not.toBeNull(), WAIT_MS);
      expect(document.querySelector(`[data-testid="finish-payment"] [data-testid="driver-payment-${figure}"]`)?.textContent).toContain(amount);
    });

  it("the wait counts on the server's clock: a phone two minutes ahead does not add them (point 13)", async () => {
    const phoneNow = Date.now();
    noteServerDate(new Date(phoneNow - 120_000).toUTCString(), phoneNow);
    // A minute ago by the server's clock, three by the phone's.
    const arrived = new Date(phoneNow - 120_000 - 60_000).toISOString();
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: arrived }) });
    await renderScreen(DriverTripView);

    // The Date header has whole seconds: up to a second either side of 01:00.
    await waitFor(() => expect(waitRows().time).toMatch(/^(00:5\d|01:0\d)$/), WAIT_MS);
    // Four minutes free left by the server's clock, not two.
    expect(waitRows().status).toMatch(new RegExp(`^${tr('trip.wait_free_left', { ...D, time: '0[34]:\\d\\d' })}$`));
  });

  it('the wait box says the server\'s rules: the service\'s free minutes, and the most minutes that are charged', async () => {
    // _wait_charge_for: the free minutes are the service's (service_type_configs.free_wait_minutes),
    // and the charged ones stop at max_billable_wait_minutes (00660).
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ free_wait_minutes: 3, per_wait_minute_rate_cup: 79 }]));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: 10 }]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: null }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_first_free', { ...D, minutes: 3 })), WAIT_MS);

    // Four minutes in: one past the three free ones, charged.
    await setRide('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 4 * 60_000 - 5_000).toISOString() });
    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 1 })), WAIT_MS);
    expect(waitRows().rule).toBe(tr('trip.wait_charged_each', { ...D, max: 10, rate: '79 CUP' }));

    // Fifteen minutes in: twelve past the free ones, and only ten are charged.
    await setRide('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 15 * 60_000 - 5_000).toISOString() });
    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 12 })), WAIT_MS);
    expect(waitRows().rule).toBe(tr('trip.wait_cap_reached', { ...D, max: 10 }));
  });

  it('a wait the server charges nothing for (a 0 rate in the band it started in) is not shown as charged', async () => {
    // _wait_charge_for multiplies the minutes by the band's rate: with 0 the charge is 0.
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ free_wait_minutes: 0, per_wait_minute_rate_cup: 79 }]));
    backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [
      { per_wait_minute_rate_cup: 0, time_window_start: null, time_window_end: null, day_of_week: null },
    ]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 10 * 60_000).toISOString() }) });
    await renderScreen(DriverTripView);

    await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_not_charged', D)), WAIT_MS);
    expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 10 }));
    expect(screenText()).not.toContain(tr('trip.wait_charged_each', { ...D, max: 20, rate: '79 CUP' }));
  });

  it('when the wait rate could not be read, the box does not promise a charge', async () => {
    backend.onPath('/rest/v1/pricing_rules', () => { throw new TypeError('Network request failed'); });
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_wait_minute_rate_cup: 79 }]));
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 8 * 60_000).toISOString() }) });
    await renderScreen(DriverTripView);

    await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_may_charge', { ...D, max: 20 })), WAIT_MS);
  });

  it('a cap that could not be read is never shown as 20, and comes back when the driver returns to the screen', async () => {
    // Codex, round 1 of tg78-driver-trip-v6: a failed read showed the server's default (20) as the
    // cap, and «Máximo alcanzado» after 25 minutes where the real cap was 40.
    let capFails = true;
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ free_wait_minutes: 3, per_wait_minute_rate_cup: 79 }]));
    backend.onPath('/rest/v1/platform_config', (req) => {
      if (capFails) throw new TypeError('Network request failed');
      return restRowsResponse(req, [{ value: 40 }]);
    });
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 25 * 60_000 - 5_000).toISOString() }) });
    await renderScreen(DriverTripView);

    await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_charged_limited', { ...D, rate: '79 CUP' })), WAIT_MS);
    expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 22 }));
    expect(screenText()).not.toContain(tr('trip.wait_cap_reached', { ...D, max: 20 }));

    capFails = false;
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(waitRows().rule).toBe(tr('trip.wait_charged_each', { ...D, max: 40, rate: '79 CUP' })), WAIT_MS);

    // A later read that fails keeps the cap already read.
    capFails = true;
    await act(async () => { refocusScreens(); });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(waitRows().rule).toBe(tr('trip.wait_charged_each', { ...D, max: 40, rate: '79 CUP' }));
  });

  it('free minutes that could not be read: the box counts and says so, and fills in when they come', async () => {
    let serviceFails = true;
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      if (serviceFails) throw new TypeError('Network request failed');
      return restRowsResponse(req, [{ free_wait_minutes: 3, per_wait_minute_rate_cup: 79 }]);
    });
    useLocationStore.setState({ ...PICKUP, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('arrived_at_pickup', { driver_arrived_at: new Date(Date.now() - 4 * 60_000 - 5_000).toISOString() }) });
    await renderScreen(DriverTripView);

    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_rules_unavailable', D)), WAIT_MS);
    expect(waitRows().rule).toBe(tr('trip.wait_rules_retry', D));
    expect(waitRows().time).toMatch(/^04:0\d$/);
    // The same rows as when the rules are known: nothing below moves when they come.
    expect(Object.keys(waitRows()).sort()).toEqual(['rule', 'status', 'time']);

    serviceFails = false;
    await act(async () => { refocusScreens(); });
    await waitFor(() => expect(waitRows().status).toBe(tr('trip.wait_past_free', { ...D, count: 1 })), WAIT_MS);
    expect(waitRows().rule).toBe(tr('trip.wait_charged_each', { ...D, max: 20, rate: '79 CUP' }));
  });

  it('during the ride, near the destination without stops, «Cancelar viaje» still offers to finish the ride', async () => {
    // With the banner gone there, this is the way to driver_finish_ride that is left (00697): a ride
    // that was done and is cancelled can no longer be charged.
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { pickup_at: new Date().toISOString() }) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(getButton(tr('trip.cancel_trip', D))).toBeTruthy(), WAIT_MS);

    await press(getButton(tr('trip.cancel_trip', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.finish_confirm_title', D)), WAIT_MS);
    // TG-109: the sheet leads with the cash to collect, and the other two figures go below it.
    expect(screenText()).toContain('COBRAS EN EFECTIVO~2,500 CUPComisión~375 CUPTe quedan~2,125 CUP');
    expect(getButton(tr('trip.finish_cancel_anyway', D))).toBeTruthy();
  });

  it('a passenger who says the ride did not end: the banner stays, the only way back to that answer', async () => {
    // A wallet ride: driver_finish_ride asks the passenger, who says no (00697). On the phone that
    // answer can also come by the hidden 30 s check, without a toast.
    backend.onPath('/rest/v1/rpc/driver_finish_ride_versioned', () => json({ error: 'rider_rejected' }));
    useLocationStore.setState({ ...westOf(DROPOFF, 30), heading: null });
    useDriverRideStore.setState({
      activeTrip: ride('in_progress', { payment_method: 'tricicoin', pickup_at: new Date().toISOString() }),
    });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(getButton(tr('trip.cancel_trip', D))).toBeTruthy(), WAIT_MS);
    expect(screenText()).not.toContain(tr('trip.finish_banner_title', D));

    await press(getButton(tr('trip.cancel_trip', D)));
    await waitFor(() => expect(getButton(tr('trip.finish_confirm_yes', D))).toBeTruthy(), WAIT_MS);
    // In the trip's unit, as every screen of the trip (TG-102).
    expect(screenText()).toContain('TE QUEDAN~2,125 TriciCoinCobras en efectivo~0 CUPComisión~375 TriciCoin');
    await press(getButton(tr('trip.finish_confirm_yes', D)));
    await waitFor(() => expect(screenText()).toContain(tr('trip.finish_rejected_title', D)), WAIT_MS);
    await press(getButton(tr('trip.finish_back', D)));
    await endModalAnimations();
    await flush();

    // Back on the trip: the banner leads, and «Llegué al destino» steps back.
    expect(screenText()).toContain(tr('trip.finish_banner_title', D));
    expect(stepAction('secondary')).toContain(tr('trip.action_arrived_destination', D));
    expect(stepAction('primary')).toBeNull();
  });
});

describe('guest pickup on the driver screen', { timeout: 30_000 }, () => {
  const label = (key: string) => tr('guest_ride.' + key, D);
  function enableGuestPickup(value: boolean) {
    backend.onPath('/rest/v1/platform_config', (req) =>
      restRowsResponse(req, req.path.includes('key=eq.guest_rides_enabled') ? [{ value }] : []),
    );
    backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) =>
      restRowsResponse(req, [{ passenger_display_name: 'Mara P.', requester_phone: '+12025550101' }]),
    );
    backend.onPath('/rest/v1/rpc/get_ride_contact_info', (req) =>
      restRowsResponse(req, [{ rider_phone: '+12025550102' }]),
    );
    useDriverRideStore.setState({ activeTrip: ride('accepted', { requester_rides_along: false }) });
  }

  it('dials both guest contacts with booking off and clears them when assignment is lost', async () => {
    enableGuestPickup(false);
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    await renderScreen(DriverTripView);
    await waitFor(() => expect(screenText()).toContain(tr('guest_ride.pickup', { ...D, name: 'Mara P.' })));
    // Check the Spanish copy independently of the dictionary used by the buttons.
    expect(screenText()).toContain('Llamar a quien viaja');
    expect(screenText()).toContain('Llamar a quien pidió el viaje');
    await press(getButton(label('call_passenger')));
    await press(getButton(label('call_requester')));
    expect(open.mock.calls.map(([url]) => url)).toEqual(['tel:+12025550102', 'tel:+12025550101']);
    expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/get_ride_guest_details'))?.body)
      .toMatchObject({ p_ride_id: RIDE_ID });

    await act(async () => { useDriverRideStore.setState({
      activeTrip: ride('accepted', { requester_rides_along: false, driver_id: 'other-driver' }),
    }); });
    expect(screenText()).not.toContain('Mara P.');
    expect(screenText()).not.toContain(label('call_requester'));
  });

  it('keeps the second guest and both call actions when the previous ride answers late', async () => {
    enableGuestPickup(true);
    const nextId = '00000000-0000-4000-8000-00000000a079';
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    const open = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
    const details = '/rest/v1/rpc/get_ride_guest_details';
    const contact = '/rest/v1/rpc/get_ride_contact_info';
    backend.onPath(details, async req => {
      if ((req.body as { p_ride_id: string }).p_ride_id === RIDE_ID) {
        await held;
        return restRowsResponse(req, [{ passenger_display_name: 'First guest', requester_phone: '+12025550101' }]);
      }
      return restRowsResponse(req, [{ passenger_display_name: 'Second guest', requester_phone: '+12025550103' }]);
    });
    backend.onPath(contact, req => restRowsResponse(req, [{
      rider_phone: (req.body as { p_ride_id: string }).p_ride_id === nextId ? '+12025550104' : '+12025550102',
    }]));
    await renderScreen(DriverTripView);
    await waitFor(() => expect(backend.requests.some(r => r.path === details)).toBe(true));
    await act(async () => {
      useDriverRideStore.setState({ activeTrip: ride('accepted', { id: nextId, requester_rides_along: false }) });
    });
    await waitFor(() => expect(screenText()).toContain('Second guest'));
    await act(async () => { finish(); });
    await waitFor(() => expect(backend.requests.some(r =>
      r.path === contact && (r.body as { p_ride_id: string }).p_ride_id === RIDE_ID,
    )).toBe(true));
    await flush();
    expect(screenText()).not.toContain('First guest');
    expect(screenText()).toContain('Second guest');
    await press(getButton(label('call_passenger')));
    await press(getButton(label('call_requester')));
    expect(open.mock.calls.map(([url]) => url)).toEqual(['tel:+12025550104', 'tel:+12025550103']);
    await act(async () => {
      useDriverRideStore.setState({ activeTrip: ride('accepted', { id: nextId, requester_rides_along: true }) });
    });
    expect(screenText()).not.toContain('Second guest');
    expect(screenText()).not.toContain(label('call_requester'));
  });
});

// TG-110 m2 B6: on the home (no trip), the recenter button goes to the edge the home picks, so it
// never sits on the right column of round buttons when the sheet rises. On the left it goes after the
// Mapbox logo and its "i" (TG-8).
describe('driver home recenter button side (TG-110 m2 B6)', () => {
  const recenter = () => getButton(tr('map.recenter', D));
  it.each([['left', `${MAP_ORNAMENT_ROW_WIDTH}px`, ''], ['right', '', '16px']] as const)('recenterSide %s', async (side, left, right) => {
    await renderScreen(() => (
      <RideMapView
        height={800}
        driverLocation={{ latitude: 23.1357, longitude: -82.3666 }}
        followMode={false}
        onRecenter={() => undefined}
        recenterBottom={500}
        recenterSide={side}
      />
    ));
    // The button comes with the map (TG-8): over its cover there is nothing to recenter.
    await act(async () => { mapSignals.styleReady?.(); mapSignals.frameReady?.(); });
    await waitFor(() => expect(recenter().style.bottom).toBe('500px'), WAIT_MS);
    expect(recenter().style.left).toBe(left);
    expect(recenter().style.right).toBe(right);
  });
});

// TG-160: «Llegué» 260 m from the destination waits for the passenger (00783).
describe('the wait for the passenger at 260 m (TG-160)', { timeout: 30_000 }, () => {
  const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  const asked = { gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null,
    gps_override_request_id: Q, gps_override_target: 'destination', gps_override_rejection_id: null, version: 10 } as Partial<Ride>;
  const eligibility = (extra: Record<string, unknown>) => ({ manual_enabled: true, eligible: false, reason: 'too_soon',
    request_id: Q, target: 'destination', answer: 'pending', rejection_id: null, ride_version: 10, ride_status: 'in_progress', ...extra });
  const manualCalls = () => backend.requests.filter((r) => r.path === '/rest/v1/rpc/driver_manual_destination_arrival');
  const waitPanel = () => document.querySelector('[data-testid="arrival-wait"]')?.textContent ?? null;
  const manualButton = () => document.querySelector('[data-testid="manual-arrival-action"]');

  beforeEach(() => {
    useDriverRideStore.setState({ arrivalWait: null });
    vi.mocked(Alert.alert).mockClear();
  });

  it('shows the wait with the live distance, and no manual action while the server says too soon', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ remaining_s: 35 })));
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_waiting_no_distance', D)), WAIT_MS);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_manual_guidance', { ...D, seconds: 35 })), WAIT_MS);
    expect(manualButton()).toBeNull();
    // Waiting more on the phone never unlocks it: only the server does.
    expect(manualCalls()).toHaveLength(0);
  });

  it('with the switch off the wait stays, without guidance or manual action', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () =>
      json(eligibility({ manual_enabled: false, reason: 'manual_arrival_disabled', remaining_s: 0 })));
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('get_destination_arrival_eligibility'))).toBe(true), WAIT_MS);
    await flush();
    expect(waitPanel()).toContain(tr('trip.arrival_waiting_no_distance', D));
    expect(waitPanel()).not.toContain(tr('trip.arrival_manual_guidance', { ...D, seconds: 0 }).slice(0, 20));
    expect(manualButton()).toBeNull();
  });

  it('without 00783 (eligibility RPC missing) the manual action never shows', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () =>
      json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }));
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitPanel()).not.toBeNull(), WAIT_MS);
    await flush();
    expect(manualButton()).toBeNull();
  });

  it('eligible after 60 s: a second explicit confirmation sends one manual arrival with the position, never a charge', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 })));
    backend.onPath('/rest/v1/rpc/driver_manual_destination_arrival', () => json({ success: true, ride_status: 'arrived_at_destination', ride_version: 11 }));
    const near = westOf(DROPOFF, 260);
    useLocationStore.setState({ ...near, heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), WAIT_MS);
    await press(getButton(tr('trip.arrival_manual_action', D)));
    // Dismissing the confirmation sends nothing.
    expect(manualCalls()).toHaveLength(0);
    const buttons = vi.mocked(Alert.alert).mock.calls[0]?.[2] as { text: string; onPress?: () => void }[];
    expect(vi.mocked(Alert.alert).mock.calls[0]?.[0]).toBe(tr('trip.arrival_manual_confirm', D));
    await act(async () => { buttons.find((b) => b.text === tr('trip.arrival_manual_confirm_yes', D))?.onPress?.(); });
    await waitFor(() => expect(useDriverRideStore.getState().activeTrip?.status).toBe('arrived_at_destination'), WAIT_MS);
    expect(manualCalls().map((r) => r.body)).toEqual([{ p_ride_id: RIDE_ID, p_request_id: Q, p_driver_lat: near.latitude, p_driver_lng: near.longitude }]);
    expect(backend.requests.some((r) => /complete_ride_and_pay|driver_finish_ride/.test(r.path))).toBe(false);
  });

  it('the wait, its distance and the manual action are pinned in the sheet footer, and the lowest snap holds them (B1)', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 })));
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), WAIT_MS);
    const footer = document.querySelector('[data-testid="sheet-footer"]');
    expect(footer?.querySelector('[data-testid="arrival-wait"]')).not.toBeNull();
    expect(footer?.querySelector('[data-testid="manual-arrival-action"]')).not.toBeNull();
    expect(footer?.textContent).toContain(tr('trip.arrival_waiting_no_distance', D).slice(0, 12));
    // 360 x 720 with a 48 px bottom inset and a footer grown by larger text: every snap holds it all.
    const footerH = 72 + 48 + 150;
    const points = tripSheetSnapPoints({ windowH: 720, topInset: 84, bottomInset: 48, footerH });
    const below = 720 - (84 + 96);
    const px = points.map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100));
    for (const h of px) expect(h).toBeGreaterThanOrEqual(24 + footerH);
  });

  it('the manual action keeps the dark outline label on the always-dark panel with the phone in light mode (TG-399)', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 })));
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), WAIT_MS);
    const title = tr('trip.arrival_manual_action', D);
    const label = [...manualButton()!.querySelectorAll<HTMLElement>('*')].find((el) => el.textContent === title && !el.children.length);
    expect(label).toBeDefined();
    // react-native-web drops className, so the colour comes from NativeWind's compiler in the light scheme:
    // primary-500 (#FF4D00) on the panel's #18203A, not primary-700 (#BF3800, 2.89:1).
    const nw = await compileNativewind(allClasses(manualButton()!));
    expect(hex(textColor(label!, nw, 'light')!.color)).toBe(colors.primary[500]);
  });

  it('an older eligible answer that arrives after a newer refusal never reopens the action (B2)', async () => {
    let n = 0;
    let releaseOld: (() => void) | null = null;
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => {
      n += 1;
      if (n === 1) {
        return new Promise((resolve) => {
          releaseOld = () => resolve(json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0, ride_version: 10 })));
        });
      }
      return json(eligibility({ eligible: false, reason: 'rider_rejected', answer: 'rejected', rejection_id: 'r-1', ride_version: 11 }));
    });
    // The trip poll has not brought the refusal yet: the row still says pending.
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(2), 8_000);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D)), WAIT_MS);
    expect(manualButton()).toBeNull();
    await act(async () => { releaseOld?.(); });
    await flush();
    expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D));
    expect(manualButton()).toBeNull();
    expect(manualCalls()).toHaveLength(0);
  });

  // B2: a read that fails after an eligible one hides the action; the RPC still decides on write.
  it.each([
    ['a transport error', () => json({ message: 'Service Unavailable' }, { status: 503 })],
    ['a missing RPC', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 })],
    ['an answer that does not parse', () => json('not an object')],
  ] as const)('hides the manual action when the next read is %s (B2)', async (_name, failure) => {
    let n = 0;
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => {
      n += 1;
      return n === 1 ? json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 })) : failure();
    });
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), WAIT_MS);
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(2), 8_000);
    await waitFor(() => expect(manualButton()).toBeNull(), WAIT_MS);
    // The wait itself stays on the sheet.
    expect(waitPanel()).toContain(tr('trip.arrival_waiting_no_distance', D));
    expect(manualCalls()).toHaveLength(0);
  });

  it('an older failed read that arrives after a newer eligible one leaves the action (B2)', async () => {
    let n = 0;
    let releaseOld: (() => void) | null = null;
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => {
      n += 1;
      if (n === 1) return new Promise((resolve) => { releaseOld = () => resolve(json({ message: 'Service Unavailable' }, { status: 503 })); });
      return json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 }));
    });
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), 8_000);
    await act(async () => { releaseOld?.(); });
    await flush();
    expect(manualButton()).not.toBeNull();
  });

  it('a refusal stays on the sheet when a later read fails (B2)', async () => {
    let n = 0;
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => {
      n += 1;
      return n === 1 ? json(eligibility({ eligible: false, reason: 'rider_rejected', answer: 'rejected', rejection_id: 'r-1' }))
        : json({ message: 'Service Unavailable' }, { status: 503 });
    });
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D)), WAIT_MS);
    await waitFor(() => expect(n).toBeGreaterThanOrEqual(2), 8_000);
    await flush();
    expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D));
    expect(manualButton()).toBeNull();
  });

  // Review R1: the manual arrival keeps the step limits of rideActionOutcome (20 s write, 8 s read-back).
  it('a manual arrival with no answer reads the ride back after 20 s, waits 8 s for it, and drops a late answer', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: true, reason: 'eligible', remaining_s: 0 })));
    backend.onPath('/rest/v1/rpc/driver_manual_destination_arrival', () => new Promise<Response>(() => {}));
    useLocationStore.setState({ ...westOf(DROPOFF, 260), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('in_progress', asked) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(manualButton()).not.toBeNull(), WAIT_MS);
    await press(getButton(tr('trip.arrival_manual_action', D)));
    const buttons = vi.mocked(Alert.alert).mock.calls[0]?.[2] as { text: string; onPress?: () => void }[];
    let answerReadBack: ((row: Ride) => void) | null = null;
    const readBack = vi.spyOn(driverService, 'getTripById').mockImplementation(() => new Promise<Ride | null>((resolve) => { answerReadBack = resolve; }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
    try {
      await act(async () => { buttons.find((b) => b.text === tr('trip.arrival_manual_confirm_yes', D))?.onPress?.(); });
      await flush();
      expect(manualCalls()).toHaveLength(1);
      await advance(19_990);
      expect(readBack).not.toHaveBeenCalled();
      await advance(20);
      // Past 20 s without an answer, the read-back starts.
      expect(readBack).toHaveBeenCalledTimes(1);
      expect(isDisabled(manualButton() as HTMLElement)).toBe(true);
      // The read-back hangs: 8 s later the action is free again, never sent twice.
      await advance(8_010);
      expect(isDisabled(manualButton() as HTMLElement)).toBe(false);
      expect(manualCalls()).toHaveLength(1);
      // Another trip on screen: the late read-back of the old one changes nothing.
      await act(async () => { useDriverRideStore.setState({ activeTrip: ride('in_progress', { id: 'other-ride' }) }); });
      await act(async () => { answerReadBack?.({ ...ride('arrived_at_destination', asked), version: 99 }); });
      await flush();
      expect(useDriverRideStore.getState().activeTrip?.id).toBe('other-ride');
      expect(useDriverRideStore.getState().activeTrip?.status).toBe('in_progress');
    } finally {
      vi.useRealTimers();
      readBack.mockRestore();
    }
    expect(backend.requests.some((r) => /complete_ride_and_pay|driver_finish_ride/.test(r.path))).toBe(false);
  });

  // Review R2: the destination question is answered «Todavía no»; the pickup one says the passenger
  // cannot see the driver. Each refusal reads its own text.
  it('a refusal at the destination says not there yet; at the pickup it still says the passenger cannot see you', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: false, reason: 'rider_rejected', answer: 'rejected', rejection_id: 'r-1' })));
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { ...asked, gps_override_rejection_id: 'r-1' } as Partial<Ride>) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D)), WAIT_MS);
    expect(waitPanel()).not.toContain(tr('trip.arrival_rejected', D));
    await setRide('driver_en_route', { ...asked, gps_override_target: 'pickup', gps_override_rejection_id: 'r-2', version: 11 } as Partial<Ride>);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_rejected', D)), WAIT_MS);
    expect(waitPanel()).not.toContain(tr('trip.arrival_rejected_destination', D));
  });

  it('a saved refusal is shown and blocks the manual action', async () => {
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json(eligibility({ eligible: false, reason: 'rider_rejected', answer: 'rejected', rejection_id: 'r-1' })));
    useDriverRideStore.setState({ activeTrip: ride('in_progress', { ...asked, gps_override_rejection_id: 'r-1' } as Partial<Ride>) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(waitPanel()).toContain(tr('trip.arrival_rejected_destination', D)), WAIT_MS);
    await flush();
    expect(manualButton()).toBeNull();
  });
});

// TG-102 R1-02: "Vas a ganar" on an accepted trip is in the trip's unit, as the summary, the detail
// and the trips list (rideAmountParity.screen.test.tsx): TriciCoin for a trip that goes to
// the driver's TriciCoin balance, CUP in cash or mixed. In CUP the same number follows in
// TriciCoin. Both are the CUP field, never estimated_fare_trc, which holds USD cents on rides from before 00379 (466 for 4,568).
describe('TG-102 R1-02: what the driver earns on an accepted trip', { timeout: 30_000 }, () => {
  // TG-109: «Te quedan», one of the three figures above the step action.
  const earned = () => document.querySelector('[data-testid="driver-payment-net"]')?.textContent;
  it.each([
    ['tricicoin', { payment_method: 'tricicoin', estimated_fare_trc: 4568 }, 'TriciCoin'],
    ['tricicoin with a legacy estimated_fare_trc', { payment_method: 'tricicoin', estimated_fare_trc: 466 }, 'TriciCoin'],
    ['split tricicoin', { payment_method: 'tricicoin', is_split: true, estimated_fare_trc: 4568 }, 'TriciCoin'],
    ['corporate', { payment_method: 'corporate', estimated_fare_trc: 4568 }, 'TriciCoin'],
    ['cash', { payment_method: 'cash', estimated_fare_trc: 4568 }, 'CUP'],
    ['mixed', { payment_method: 'mixed', estimated_fare_trc: 4568 }, 'CUP'],
  ] as const)('a %s trip', async (_name, fields, unit) => {
    useLocationStore.setState({ ...westOf(PICKUP, 1200), heading: null });
    useDriverRideStore.setState({ activeTrip: ride('accepted', { estimated_fare_cup: 4568, ...fields } as Partial<Ride>) });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(earned()).toBe(`Te quedan~3,883 ${unit}`));
    // Cash is always in CUP: a trip that goes to the TriciCoin balance says that there is none.
    expect(screenText().replace(/Cobras en efectivo~?0 CUP/g, '')).not.toMatch(unit === 'CUP' ? /\d TriciCoin/ : /\d CUP/);
    expect(screenText()).not.toMatch(/\b(?:396|466)\b/);
  });
});

// TG-36: the estimate has the passenger's discounts in it. The platform pays the driver back a
// promotion (00481) but not the shared-ride discount (00347), and the screen promised that one too.
describe('what the trip should leave the driver', () => {
  it.each([
    ['no discount', {}, '2,125'],
    ['a promotion', { discount_amount_cup: 500, promo_code_id: 'a1000000-0000-0000-0000-000000000001' }, '2,125'],
    ['a partner place', { discount_amount_cup: 500, partner_discount_cup: 500 }, '2,125'],
    ['a discount nobody pays back', { discount_amount_cup: 500 }, '1,700'],
    ['a shared ride', { discount_amount_cup: 500, shared_ride_discount_cup: 500 }, '1,700'],
  ])('with %s', async (_, fields, keeps) => {
    useDriverRideStore.setState({ activeTrip: ride('accepted', fields as Partial<Ride>) });
    await renderScreen(DriverTripView);
    // TG-109: in the figures above the step action, as an estimate until the ride is charged.
    await waitFor(() => expect(document.querySelector('[data-testid="driver-payment-net"]')?.textContent)
      .toBe(`${tr('trip_payment.net', D)}~${keeps} CUP`), WAIT_MS);
  });

  // TG-102: what stays is said in the currency it reaches the driver in.
  it.each([
    ['tricicoin', '2,125 TriciCoin'],
    ['cash', '2,125 CUP'],
  ])('paid with %s: %s', async (payment_method, amount) => {
    useDriverRideStore.setState({ activeTrip: { ...ride('accepted'), payment_method, estimated_fare_trc: 2500 } as unknown as Ride });
    await renderScreen(DriverTripView);
    await waitFor(() => expect(document.querySelector('[data-testid="driver-payment-net"]')?.textContent).toContain(`~${amount}`), WAIT_MS);
  });
});

// Codex on #2076: the map drew a route of its own, so it could go through the tunnel while the voice went round.
// Its own keeps up behind, as without TG-89: tripMapRequests.screen.test.tsx counts what it asks for.
describe('the line of the map (TG-89)', () => {
  it("is the navigation's while it guides, also after it is worked out again", async () => {
    await renderScreen(MapLine);
    await setRide('driver_en_route');
    await moveDriverTo(westOf(PICKUP, 1200));
    expect(mapAsks.live).toBe(true);
    await renderScreen(DriverTripView);
    await waitFor(() => expect(navBanner()).toBeTruthy(), WAIT_MS);
    expect(mapLine?.[0]?.longitude).toBeCloseTo(westOf(PICKUP, 1200).longitude, 6);
    expect(mapLine?.at(-1)?.longitude).toBeCloseTo(PICKUP.longitude, 6);
    expect(mapAsks.live).toBe(true);

    const off = northOf(westOf(PICKUP, 900), 120);
    await moveDriverTo(off);
    await waitFor(() => expect(mapLine?.[0]?.latitude).toBeCloseTo(off.latitude, 6), WAIT_MS);

    await press(getButton(tr('nav.stop', D)));
    expect(mapLine).toBeNull();
    expect(mapAsks.live).toBe(true);
  });
});
