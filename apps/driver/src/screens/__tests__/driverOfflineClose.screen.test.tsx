import { getPendingRideCloses, __forgetPendingRideCloses } from '@/services/pendingRideClose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState, Alert } from 'react-native';
import { act } from 'react';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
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

import { useFinishRide } from '@/hooks/useFinishRide';
import { TripActionFeedback } from '@/components/trip/TripActionFeedback';
import { requestTripSync, useDriverRideInit } from '@/hooks/useDriverRide';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { demoteBgLocationToOnline } from '@/services/locationBackgroundTask';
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
  __resetVersionedRpcs();
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
  useLocationStore.setState({ latitude: 23.1352, longitude: -82.3597, heading: null });
});

describe('one close attempt across the real finish controls', () => {
  it.each(['regular', 'gps'] as const)('%s shows charging then a durable check with no automatic resend', async (path) => {
    const backend = installFakeSupabase();
    await backend.signIn({ id: USER });
    const trip = row(path === 'regular' ? 'arrived_at_destination' : 'arrived_at_pickup');
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/', () => json(null));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip]));
    backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json({ distance_m: 2500, point_count: 10 }));
    for (const name of ['complete_ride_and_pay', 'complete_ride_and_pay_versioned', 'driver_finish_ride', 'driver_finish_ride_versioned']) {
      backend.onPath(`/rest/v1/rpc/${name}`, () => new Promise<Response>(() => {}));
    }
    useDriverRideStore.getState().setActiveTrip(trip);
    useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
    await renderScreen(DriverTripView);
    if (path === 'gps') await press(getButton('Ya terminé el viaje'));
    const button = getButton(path === 'gps' ? 'Sí, terminar y cobrar' : 'Finalizar viaje');
    await press(button);
    expect(screenText()).toContain('Cobrando…');
    await press(button);
    await advance(34_000);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    await advance(60_000);
    expect(backend.requests.filter((r) => /rpc\/(complete_ride_and_pay|driver_finish_ride)/.test(r.path))).toHaveLength(1);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe(trip.status);
  });
});

const CLOSE_PATH = /rpc\/(complete_ride_and_pay|driver_finish_ride)/;
const closeCalls = (backend: ReturnType<typeof installFakeSupabase>) => backend.requests.filter((r) => CLOSE_PATH.test(r.path));
const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
function RecoveringTrip() {
  useDriverRideInit();
  const trip = useDriverRideStore((s) => s.activeTrip);
  return trip ? <DriverTripView /> : <TripActionFeedback />;
}
async function scenario(path: 'regular' | 'gps') {
  const backend = installFakeSupabase();
  await backend.signIn({ id: USER });
  let server = { ...row(path === 'regular' ? 'arrived_at_destination' : 'arrived_at_pickup'), payment_method: path === 'gps' ? 'tricicoin' : 'cash' } as Ride;
  let offline = false;
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json({ distance_m: 2500, point_count: 10 }));
  backend.onPath('/rest/v1/rides', (req) => {
    if (offline) throw new TypeError('Network request failed');
    const active = !['completed', 'canceled', 'disputed'].includes(server.status);
    if (req.path.includes('driver_id=eq.') && !active) return emptyRestResponse(req);
    return restRowsResponse(req, [server]);
  });
  useDriverRideStore.getState().setActiveTrip(server);
  useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
  const onClose = (handler: () => Response | Promise<Response>) => {
    for (const name of path === 'regular' ? ['complete_ride_and_pay_versioned', 'complete_ride_and_pay'] : ['driver_finish_ride_versioned', 'driver_finish_ride']) {
      backend.onPath(`/rest/v1/rpc/${name}`, handler);
    }
  };
  const charge = () => { server = { ...server, status: 'completed', version: (server.version ?? 0) + 1,
    completed_at: new Date().toISOString(), final_fare_cup: 2974, payment_method: 'mixed',
    wallet_amount_cup: 1800, cash_amount_cup: 1174, wait_time_charge_cup: 120, wait_time_minutes: 6,
    actual_duration_s: 731, actual_distance_m: 2500 }; };
  const tap = async () => {
    if (path === 'gps') await press(getButton('Ya terminé el viaje'));
    await press(getButton(path === 'regular' ? 'Finalizar viaje' : 'Sí, terminar y cobrar'));
    await settle();
  };
  return { backend, onClose, charge, tap, get server() { return server; },
    set server(value: Ride) { server = value; }, set offline(value: boolean) { offline = value; } };
}

describe('read-only recovery of both close paths', () => {
  it.each(['regular', 'gps'] as const)('%s keeps the check after a lost charged reply and restart, then shows server cash and wait once', async (path) => {
    const s = await scenario(path);
    s.onClose(() => { s.charge(); s.offline = true; throw new TypeError('Network request failed'); });
    const first = await renderScreen(DriverTripView);
    await s.tap();
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
    await first.unmount();
    __forgetPendingRideCloses();
    useDriverRideStore.setState(useDriverRideStore.getInitialState());
    await renderScreen(RecoveringTrip);
    await settle();
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    s.offline = false;
    await act(async () => { requestTripSync(); });
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ status: 'completed', final_fare_cup: 2974,
      payment_method: 'mixed', cash_amount_cup: 1174, wait_time_charge_cup: 120, wait_time_minutes: 6, actual_duration_s: 731 });
    expect(screenText()).toMatch(/1[.,\s]?174/);
    expect(screenText()).toMatch(/6 min/);
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    expect(screenText()).not.toContain('Cierre pendiente de confirmación');
  });

  it('an active read never resubmits a close; a second explicit decision needs another fresh read', async () => {
    const s = await scenario('regular');
    s.onClose(() => { throw new TypeError('Network request failed'); });
    await renderScreen(DriverTripView);
    await s.tap();
    expect(screenText()).toContain('El viaje sigue activo. Revisa el estado antes de confirmar otra vez.');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    const before = s.backend.requests.filter((r) => r.path.includes('/rides')).length;
    s.onClose(() => { s.charge(); return json({ ...s.server, ride_version: s.server.version }); });
    await press(getButton('El viaje sigue activo. Revisa el estado antes de confirmar otra vez.'));
    const options = vi.mocked(Alert.alert).mock.calls.at(-1)?.[2];
    const yes = options?.find((button) => button.text === 'Sí, terminar y cobrar');
    expect(yes).toBeDefined();
    await act(async () => { yes!.onPress!(); });
    await settle();
    expect(s.backend.requests.filter((r) => r.path.includes('/rides')).length).toBeGreaterThan(before);
    expect(closeCalls(s.backend)).toHaveLength(2);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');
  });

  it('a stalled distance preparation cannot dispatch after the action deadline', async () => {
    const s = await scenario('regular');
    let resolve: (r: Response) => void = () => {};
    s.backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => new Promise<Response>((done) => { resolve = done; }));
    await renderScreen(DriverTripView);
    await s.tap();
    expect(screenText()).toContain('Cobrando…');
    await advance(25_001);
    resolve(json({ distance_m: 2500, point_count: 10 }));
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(0);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(0);
  });

  it.each(['failed', 'stalled'] as const)('a %s close-marker save sends no payment, including after a late storage completion', async (mode) => {
    const s = await scenario('regular');
    const write = AsyncStorage.setItem.bind(AsyncStorage);
    let finishStorage: () => void = () => {};
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) => {
      if (!key.startsWith('@tricigo/pending-ride-close:')) return write(key, value);
      if (mode === 'failed') return Promise.reject(new Error('Storage full'));
      return new Promise<void>((resolve) => { finishStorage = () => { void write(key, value).then(resolve); }; });
    });
    await renderScreen(DriverTripView);
    await s.tap();
    if (mode === 'stalled') await advance(2001);
    expect(screenText()).toContain('No pudimos guardar el cierre. No se envió la solicitud.');
    finishStorage();
    await settle();
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(0);
    vi.restoreAllMocks();
  });
});

describe('passenger approval is read, and each approval has one durable continuation', () => {
  it('does not write-poll, survives a lost approval read, and never consumes the same approval twice after a lost charged reply', async () => {
    const s = await scenario('gps');
    const asked = new Date().toISOString();
    s.onClose(() => {
      s.server = { ...s.server, finish_requested_at: asked, version: 2 };
      return json({ status: 'awaiting_rider', requested_at: asked, ride_version: 2 });
    });
    const screen = await renderScreen(DriverTripView);
    await s.tap();
    await advance(30_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    s.server = { ...s.server, finish_confirmed_at: new Date().toISOString(), version: 3 };
    s.offline = true;
    await advance(5000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    s.onClose(() => { s.charge(); s.offline = true; throw new TypeError('Network request failed'); });
    s.offline = false;
    await advance(5000);
    expect(closeCalls(s.backend)).toHaveLength(2);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    const charged = s.server;
    s.server = { ...row('arrived_at_pickup'), finish_requested_at: asked, version: 2 };
    s.offline = false;
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(2);
    await screen.unmount();
    __forgetPendingRideCloses();
    useDriverRideStore.setState(useDriverRideStore.getInitialState());
    await renderScreen(RecoveringTrip);
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(2);
    s.server = charged;
    await act(async () => { requestTripSync(); });
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');
    expect(closeCalls(s.backend)).toHaveLength(2);
  });

  it('keeps a lost cash response under reconciliation even when an older row still says awaiting', async () => {
    const s = await scenario('gps');
    const asked = new Date().toISOString();
    s.onClose(() => { s.server = { ...s.server, finish_requested_at: asked, version: 2 }; return json({ status: 'awaiting_rider', requested_at: asked }); });
    await renderScreen(DriverTripView);
    await s.tap();
    await advance(60_001);
    s.onClose(() => { throw new TypeError('Network request failed'); });
    await press(getButton(/Cobrar.*efectivo/));
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(2);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(2);
  });

  it('shows a passenger rejection and stops without another payment call', async () => {
    const s = await scenario('gps');
    const asked = new Date().toISOString();
    s.onClose(() => { s.server = { ...s.server, finish_requested_at: asked, version: 2 }; return json({ status: 'awaiting_rider', requested_at: asked }); });
    await renderScreen(DriverTripView);
    await s.tap();
    s.server = { ...s.server, finish_rejected_at: new Date().toISOString(), version: 3 };
    await advance(5000);
    expect(screenText()).toContain('El pasajero dice que el viaje no terminó');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });
});

describe('a lost awaiting_rider reply is recovered from the server request', () => {
  // The first GPS finish commits finish_requested_at, then its reply is lost.
  async function lostAwaitingReply() {
    const s = await scenario('gps');
    const asked = new Date().toISOString();
    s.onClose(() => {
      s.server = { ...s.server, finish_requested_at: asked, version: 2 };
      throw new TypeError('Network request failed');
    });
    return { s, asked };
  }
  const chargeOnClose = (s: Awaited<ReturnType<typeof scenario>>) => s.onClose(() => {
    s.charge();
    return json({ status: 'completed', final_fare_cup: 2974, finished_via: 'driver_trail_rider_confirmed', ride_version: s.server.version });
  });

  it('a passenger approval after the lost reply allows exactly one continuation', async () => {
    const { s } = await lostAwaitingReply();
    await renderScreen(DriverTripView);
    await s.tap();
    await advance(5000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    chargeOnClose(s);
    s.server = { ...s.server, finish_confirmed_at: new Date().toISOString(), version: 3 };
    await advance(60_000);
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(2);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(2);
  });

  it('a passenger rejection after the lost reply is shown without a charge', async () => {
    const { s } = await lostAwaitingReply();
    await renderScreen(DriverTripView);
    await s.tap();
    await advance(5000);
    s.server = { ...s.server, finish_rejected_at: new Date().toISOString(), version: 3 };
    await advance(60_000);
    await settle();
    expect(screenText()).toContain('El pasajero dice que el viaje no terminó');
    expect(closeCalls(s.backend)).toHaveLength(1);
    expect(getPendingRideCloses(DRIVER)).toHaveLength(0);
  });

  it('after a restart, the approval of the lost request allows exactly one continuation', async () => {
    const { s } = await lostAwaitingReply();
    const screen = await renderScreen(DriverTripView);
    await s.tap();
    await advance(5000);
    expect(closeCalls(s.backend)).toHaveLength(1);
    await screen.unmount();
    __forgetPendingRideCloses();
    useDriverRideStore.setState(useDriverRideStore.getInitialState());
    chargeOnClose(s);
    s.server = { ...s.server, finish_confirmed_at: new Date().toISOString(), version: 3 };
    await renderScreen(RecoveringTrip);
    await advance(90_000);
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(2);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(2);
  });
});

describe('close ownership, freshness and confirmed refusals', () => {
  it('both mounted hooks share a synchronous claim, including two taps before repaint', async () => {
    const s = await scenario('regular');
    s.onClose(() => new Promise<Response>(() => {}));
    let otherConfirm = () => {};
    function Twin() { const finish = useFinishRide(); otherConfirm = finish.confirm; return <DriverTripView />; }
    await renderScreen(Twin);
    const button = getButton('Finalizar viaje') as HTMLElement;
    await act(async () => { button.click(); otherConfirm(); button.click(); });
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(1);
    expect(screenText()).toContain('Cobrando…');
    await advance(34_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });

  it.each(['regular', 'gps'] as const)('%s sends nothing and gives a reason when known offline', async (path) => {
    const s = await scenario(path);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    await renderScreen(DriverTripView);
    expect(screenText()).toContain('Necesitas conexión para continuar.');
    if (path === 'regular') await press(getButton('Finalizar viaje'));
    else { await press(getButton('Ya terminé el viaje')); await press(getButton('Sí, terminar y cobrar')); }
    expect(closeCalls(s.backend)).toHaveLength(0);
    await act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(0);
  });

  it('an outstanding original call keeps an active read from enabling another payment decision', async () => {
    const s = await scenario('regular');
    s.onClose(() => new Promise<Response>(() => {}));
    await renderScreen(DriverTripView);
    await s.tap();
    await advance(60_000);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    expect(queryAllButtons('El viaje sigue activo. Revisa el estado antes de confirmar otra vez.')).toHaveLength(0);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });

  it.each(['null', 'stale', 'failed'] as const)('a %s close read never clears the block or authorizes another charge', async (mode) => {
    const s = await scenario('regular');
    s.onClose(() => { throw new TypeError('Network request failed'); });
    s.backend.onPath('/rest/v1/rides', (req) => {
      if (mode === 'failed') throw new TypeError('Network request failed');
      return mode === 'null' ? emptyRestResponse(req) : restRowsResponse(req, [{ ...s.server, version: 0 }]);
    });
    await renderScreen(DriverTripView);
    await s.tap();
    await press(getButton('Consultar estado'));
    await advance(60_000);
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    expect(queryAllButtons('El viaje sigue activo. Revisa el estado antes de confirmar otra vez.')).toHaveLength(0);
    expect(closeCalls(s.backend)).toHaveLength(1);
    expect(getPendingRideCloses(DRIVER)).toHaveLength(1);
  });

  it('a changed status requests a read and never retries GPS finish on its own', async () => {
    const s = await scenario('gps');
    s.onClose(() => { s.server = { ...s.server, status: 'in_progress', version: 2 }; return json({ error: 'ride_changed', status: 'in_progress' }); });
    await renderScreen(DriverTripView);
    await s.tap();
    expect(screenText()).toContain('Cierre pendiente de confirmación');
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('in_progress');
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });

  it('a confirmed missing-proof refusal is inline with support and stops the attempt', async () => {
    const s = await scenario('gps');
    let refuse: (r: Response) => void = () => {};
    s.onClose(() => new Promise<Response>((resolve) => { refuse = resolve; }));
    await renderScreen(DriverTripView);
    await s.tap();
    expect(screenText()).toContain('Cobrando…');
    refuse(json({ error: 'no_trail_proof' }));
    await settle();
    expect(screenText()).toContain('No pudimos confirmar el recorrido');
    expect(getButton('Escribir a soporte')).toBeTruthy();
    expect(getPendingRideCloses(DRIVER)).toEqual([]);
    await advance(60_000);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });

  it('a dispute after a confirmed zero-fare charge still resolves through the payment summary', async () => {
    const s = await scenario('regular');
    s.onClose(() => { s.charge(); s.server = { ...s.server, status: 'disputed', final_fare_cup: 0, wallet_amount_cup: 0, cash_amount_cup: 0 }; throw new TypeError('Network request failed'); });
    await renderScreen(DriverTripView);
    await s.tap();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ status: 'completed', final_fare_cup: 0 });
    expect(getPendingRideCloses(DRIVER)).toEqual([]);
    expect(closeCalls(s.backend)).toHaveLength(1);
  });

  it('a late marker save for another account cannot dispatch or change the new trip', async () => {
    const s = await scenario('regular');
    const write = AsyncStorage.setItem.bind(AsyncStorage);
    let release: () => void = () => {};
    vi.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) => key.startsWith('@tricigo/pending-ride-close:')
      ? new Promise<void>((resolve) => { release = () => { void write(key, value).then(resolve); }; }) : write(key, value));
    await renderScreen(DriverTripView);
    await s.tap();
    const next = { ...row('in_progress'), id: '55555555-5555-4555-8555-555555555555', driver_id: '66666666-6666-4666-8666-666666666666', version: 9 };
    await act(async () => {
      useDriverStore.setState({ profile: { id: next.driver_id, status: 'approved', is_online: true } as never });
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(next);
    });
    release();
    await settle();
    expect(closeCalls(s.backend)).toHaveLength(0);
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(next.id);
    expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

it('a stalled open-trip save cannot hold the close forever or dispatch after its budget', async () => {
  const s = await scenario('regular');
  const write = AsyncStorage.setItem.bind(AsyncStorage);
  let release: () => void = () => {};
  vi.spyOn(AsyncStorage, 'setItem').mockImplementation((key, value) => key.startsWith('@tricigo/open-trips:')
    ? new Promise<void>((resolve) => { release = () => { void write(key, value).then(resolve); }; }) : write(key, value));
  await renderScreen(DriverTripView);
  await s.tap();
  await advance(25_001);
  expect(screenText()).toContain('Cierre pendiente de confirmación');
  expect(closeCalls(s.backend)).toHaveLength(0);
  release();
  await settle();
  expect(closeCalls(s.backend)).toHaveLength(0);
  vi.restoreAllMocks();
});

it.each(['canceled', 'reassigned'] as const)('resolves a confirmed %s outcome without a payment summary', async (outcome) => {
  const s = await scenario('regular');
  s.onClose(() => {
    s.server = { ...s.server, status: outcome === 'canceled' ? 'canceled' : 'searching',
      driver_id: outcome === 'canceled' ? DRIVER : '66666666-6666-4666-8666-666666666666', version: 2 };
    throw new TypeError('Network request failed');
  });
  await renderScreen(DriverTripView);
  await s.tap();
  expect(useDriverRideStore.getState().activeTrip).toBeNull();
  expect(getPendingRideCloses(DRIVER)).toEqual([]);
  expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'info', text1: outcome === 'canceled' ? 'Viaje cancelado' : 'Perdimos tu conexión' }));
  expect(demoteBgLocationToOnline).toHaveBeenCalledTimes(1);
  expect(closeCalls(s.backend)).toHaveLength(1);
});

it('a phone clock moved backwards cannot authorize a late preparatory read to charge', async () => {
  const s = await scenario('regular');
  let answer: (r: Response) => void = () => {};
  s.backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => new Promise<Response>((resolve) => { answer = resolve; }));
  await renderScreen(DriverTripView);
  await s.tap();
  vi.setSystemTime(Date.now() - 3_600_000);
  await advance(25_001);
  answer(json({ distance_m: 2500, point_count: 10 }));
  await settle();
  expect(closeCalls(s.backend)).toHaveLength(0);
  expect(screenText()).toContain('Cierre pendiente de confirmación');
});

it.each(['regular', 'gps'] as const)('%s treats an empty payment response as unconfirmed instead of inventing a completed ride', async (path) => {
  const s = await scenario(path);
  s.onClose(() => json({}));
  await renderScreen(DriverTripView);
  await s.tap();
  expect(useDriverRideStore.getState().activeTrip?.status).not.toBe('completed');
  expect(screenText()).toContain('Cierre pendiente de confirmación');
  expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
  expect(closeCalls(s.backend)).toHaveLength(1);
});
