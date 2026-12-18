import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppState } from 'react-native';
import { act } from 'react';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, emptyRestResponse } from '@tricigo/screen-test/fakeSupabase';

const network = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn((fn) => { network.listeners.add(fn); return () => network.listeners.delete(fn); }), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@tricigo/utils', async (original) => ({ ...await original<typeof import('@tricigo/utils')>(), fetchNavigationRoute: vi.fn(async () => null) }));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return { ...actual, rideService: { ...actual.rideService, subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })), subscribeToWaypoints: vi.fn(() => ({ unsubscribe: vi.fn() })) } };
});

import { useDriverRideInit } from '@/hooks/useDriverRide';
import { DriverTripView } from '@/components/DriverTripView';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useLocationStore } from '@/stores/location.store';
import { __resetPendingTripStep, getPendingTripStep } from '@/services/pendingTripStep';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';

const DRIVER = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const RIDE = '33333333-3333-4333-8333-333333333333';
const row = (status: Ride['status']): Ride => ({
  id: RIDE, driver_id: DRIVER, customer_id: '44444444-4444-4444-8444-444444444444', status, version: 1,
  service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
  estimated_distance_m: 2500, estimated_duration_s: 600, estimated_fare_cup: 2600,
  accepted_at: new Date().toISOString(), created_at: new Date().toISOString(),
} as Ride);

beforeEach(async () => {
  __forgetPendingRideCloses();
  await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
  vi.useFakeTimers();
  await __resetPendingTripStep();
  __resetStatusTransitionBuffer();
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
  useLocationStore.setState({ latitude: 23.1352, longitude: -82.3597, heading: null });
});

describe('durable trip step feedback', () => {
  it.each([
    ['accepted', 'Voy en camino'], ['driver_en_route', 'Llegué al pasajero'],
    ['arrived_at_pickup', 'Iniciar viaje'], ['in_progress', 'Llegué al destino'],
  ] as const)('%s stays confirmed with visible saving and pending feedback after a dropped tap', async (status, label) => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row(status)]));
    for (const rpc of ['update_ride_status_versioned', 'update_ride_status_v2']) {
      backend.onPath(`/rest/v1/rpc/${rpc}`, () => new Promise<Response>(() => {}));
    }
    useDriverRideStore.getState().setActiveTrip(row(status));
    const first = await renderScreen(DriverTripView);
    await press(getButton(label));
    expect(screenText()).toContain('Guardando…');
    await press(getButton(label));
    await advance(20_001);
    expect(screenText()).toContain('Paso pendiente. Lo enviaremos cuando vuelva la conexión.');
    expect(useDriverRideStore.getState().activeTrip?.status).toBe(status);
    expect(getPendingTripStep(DRIVER)?.fromStatus).toBe(status);
    expect(backend.requests.filter((r) => /rpc\/update_ride_status/.test(r.path))).toHaveLength(1);
    const id = getPendingTripStep(DRIVER)?.id;
    await first.unmount();
    await renderScreen(DriverTripView);
    expect(screenText()).toContain('Paso pendiente. Lo enviaremos cuando vuelva la conexión.');
    expect(getPendingTripStep(DRIVER)?.id).toBe(id);
  });
});

const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
function TripWithRecovery() { useDriverRideInit(); return <DriverTripView />; }

describe('step recovery feedback', () => {
  it('stores a step during a known outage and sends it once on verified reachability', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row('accepted')]));
    backend.onPath('/rest/v1/rpc/update_ride_status_versioned', () => json({ success: true, ride_version: 2 }));
    useDriverRideStore.getState().setActiveTrip(row('accepted'));
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    await renderScreen(DriverTripView);
    await press(getButton('Voy en camino'));
    expect(getPendingTripStep(DRIVER)).toMatchObject({ fromStatus: 'accepted' });
    expect(backend.requests.filter((r) => /rpc\/update_ride_status/.test(r.path))).toHaveLength(0);
    expect(screenText()).toContain('Paso pendiente. Lo enviaremos cuando vuelva la conexión.');
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    await settle();
    expect(backend.requests.filter((r) => /rpc\/update_ride_status/.test(r.path))).toHaveLength(1);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('driver_en_route');
    expect(getPendingTripStep(DRIVER)).toBeNull();
  });

  it('keeps a permanent resend refusal inline after remount and stops resending', async () => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [row('accepted')]));
    let refuse = false;
    backend.onPath('/rest/v1/rpc/update_ride_status_versioned', () => {
      if (!refuse) throw new TypeError('Network request failed');
      return json({ code: 'P0001', message: 'Forbidden' }, { status: 400 });
    });
    useDriverRideStore.getState().setActiveTrip(row('accepted'));
    const first = await renderScreen(DriverTripView);
    await press(getButton('Voy en camino'));
    refuse = true;
    await advance(30_000);
    expect(screenText()).toContain('No se pudo actualizar el estado del viaje. Forbidden');
    expect(getPendingTripStep(DRIVER)).toBeNull();
    await first.unmount();
    await renderScreen(DriverTripView);
    expect(screenText()).toContain('No se pudo actualizar el estado del viaje. Forbidden');
    await advance(60_000);
    expect(backend.requests.filter((r) => /rpc\/update_ride_status/.test(r.path))).toHaveLength(2);
  });

  it('ignores an old snapshot and explains a newer reclaim to accepted during a tap', async () => {
    const listeners = new Set<(state: string) => void>();
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      listeners.add(fn); return { remove: () => { listeners.delete(fn); } };
    }) as never);
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    let server = row('in_progress');
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [server]));
    let answer: (r: Response) => void = () => {};
    backend.onPath('/rest/v1/rpc/update_ride_status_versioned', () => new Promise<Response>((resolve) => { answer = resolve; }));
    useDriverRideStore.getState().setActiveTrip(server);
    await renderScreen(TripWithRecovery);
    await press(getButton('Llegué al destino'));
    await act(async () => {
      const store = useDriverRideStore.getState();
      expect(store.applyServerTrip({ ...row('accepted'), version: 0 }, store.tripTicket())).toBe('stale');
    });
    expect(screenText()).not.toContain('El viaje cambió.');
    server = { ...row('accepted'), version: 4 };
    await act(async () => { for (const fn of listeners) fn('active'); });
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('accepted');
    expect(screenText()).toContain('El viaje cambió. El paso confirmado es «Aceptado».');
    answer(json({ success: true, ride_version: 2 }));
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('accepted');
    vi.restoreAllMocks();
  });
});
