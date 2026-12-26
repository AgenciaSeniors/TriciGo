import { getPendingRideCloses, __forgetPendingRideCloses } from '@/services/pendingRideClose';
// ============================================================
// Driver trip buttons with no connection, or a slow one (TG-96 points 1 to 4, TG-76).
//
// The real offer card and the real trip hooks (useDriverRideActions, useFinishRide) run against
// the fake backend: a handler that throws TypeError('Network request failed') is a dropped line,
// which supabase-js turns into the same plain error object a phone gets. A handler that never
// answers is a request stuck on a slow line.
//
// The rule under test: the screen never moves ahead of the server. When a step fails or has no
// answer in time, the app reads the ride back before saying anything.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { logger, riderArrivalPrompt } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, queryAllButtons, renderScreen, screenText, isDisabled, waitFor } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  json,
  restRowsResponse,
  emptyRestResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
const net = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean | null }) => void>() }));
vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn((fn) => { net.listeners.add(fn); return () => net.listeners.delete(fn); }), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
// Realtime presence would open a socket: not what these tests are about.
vi.mock('@tricigo/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/api')>();
  return {
    ...actual,
    presenceService: {
      ...actual.presenceService,
      joinRideSearch: vi.fn(),
      leaveRideSearch: vi.fn(),
      broadcastDriverAccepted: vi.fn(),
    },
    rideService: {
      ...actual.rideService,
      subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })),
    },
  };
});

import { IncomingRideCard } from '@/components/IncomingRideCard';
import { useDriverRideActions, useDriverRideInit } from '@/hooks/useDriverRide';
import { useFinishRide } from '@/hooks/useFinishRide';
import { getPendingTransitionCount, __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';
import { __forgetPendingTripStepInMemory, __resetPendingTripStep, getPendingTripStep, loadPendingTripStep } from '@/services/pendingTripStep';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { demoteBgLocationToOnline } from '@/services/locationBackgroundTask';
import { rememberOpenTrip, getOpenTrips } from '@/services/openTrip';
import { useOfferPauseStore } from '@/stores/offerPause.store';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const RIDER_ID = '44444444-4444-4444-8444-444444444444';

const ACCEPT = 'Aceptar viaje';
const NEXT_STEP = 'Siguiente paso';
const FINISH = 'Terminar y cobrar';
const CLOSE_SUMMARY = 'Cerrar resumen';
const FINISH_HERE = 'El pasajero ya llegó';

const dropped = () => {
  throw new TypeError('Network request failed');
};
const never = () => new Promise<Response>(() => {});

function rideRow(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_ID,
    status: 'accepted',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: { latitude: 23.1352, longitude: -82.3597 },
    dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
    pickup_address: 'El Capitolio',
    dropoff_address: 'Hotel Nacional',
    estimated_fare_cup: 2600,
    estimated_distance_m: 2500,
    estimated_duration_s: 600,
    created_at: new Date().toISOString(),
    accepted_at: new Date().toISOString(),
    // rides.version (00731): the screen applies a snapshot only when its version is newer.
    version: 1,
    ...overrides,
  } as Ride;
}

function Harness() {
  const { acceptRide, advanceStatus, cancelTrip, clearCompletedTrip } = useDriverRideActions();
  const finish = useFinishRide();
  const trip = useDriverRideStore((s) => s.activeTrip);
  const request = useDriverRideStore((s) => s.incomingRequests[0] ?? null);
  const removeRequest = useDriverRideStore((s) => s.removeRequest);
  return (
    <View>
      <Text>{`Estado: ${trip?.status ?? 'sin viaje'}`}</Text>
      {request && !trip ? (
        <IncomingRideCard
          ride={request}
          onAccept={acceptRide}
          onExpire={removeRequest}
          driverCustomRateCup={null}
          serviceConfig={null}
        />
      ) : null}
      {trip ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Cancelar viaje" onPress={() => { void cancelTrip('too_far'); }}>
          <Text>Cancelar viaje</Text>
        </Pressable>
      ) : null}
      {trip ? (
        <Pressable accessibilityRole="button" accessibilityLabel={NEXT_STEP} onPress={() => { void advanceStatus(); }}>
          <Text>{NEXT_STEP}</Text>
        </Pressable>
      ) : null}
      {trip ? (
        <Pressable accessibilityRole="button" accessibilityLabel={FINISH} onPress={() => { finish.open(); finish.confirm(); }}>
          <Text>{FINISH}</Text>
        </Pressable>
      ) : null}
      {trip?.status === 'in_progress' ? (
        <Pressable accessibilityRole="button" accessibilityLabel={FINISH_HERE} onPress={() => { void advanceStatus({ confirmFar: true }); }}>
          <Text>{FINISH_HERE}</Text>
        </Pressable>
      ) : null}
      {trip?.status === 'completed' ? (
        <Pressable accessibilityRole="button" accessibilityLabel={CLOSE_SUMMARY} onPress={clearCompletedTrip}>
          <Text>{CLOSE_SUMMARY}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

let backend: FakeSupabase;
/** The rides row the fake backend serves, or a dropped line. */
let serverRide: Ride | null;
let ridesReadDropped: boolean;

function rpc(name: string): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith(`/rest/v1/rpc/${name}`));
}

/** The step goes to update_ride_status_versioned (00731), or to update_ride_status_v2 without it. */
const stepPaths = ['/rest/v1/rpc/update_ride_status_v2', '/rest/v1/rpc/update_ride_status_versioned'];
function onStep(handler: (req: FakeRequest) => Response | Promise<Response>): void {
  for (const path of stepPaths) backend.onPath(path, handler);
}
function stepCalls(rideId?: string): FakeRequest[] {
  return backend.requests.filter((r) => stepPaths.some((p) => r.path.startsWith(p))
    && (!rideId || (r.body as { p_ride_id: string }).p_ride_id === rideId));
}
/** The ride's version on the fake server: every step it takes writes a newer one. */
let serverVersion = 100;
const stepOk = () => json({ success: true, ride_version: ++serverVersion });

function toastTexts(): string[] {
  return vi.mocked(Toast.show).mock.calls.map(([options]) => String((options as { text1?: string }).text1 ?? ''));
}

function screenStatus(): string | null {
  return useDriverRideStore.getState().activeTrip?.status ?? null;
}

beforeEach(async () => {
  __forgetPendingRideCloses();
  await act(async () => { for (const fn of net.listeners) fn({ isConnected: true, isInternetReachable: true }); });
  vi.useRealTimers();
  backend = installFakeSupabase();
  await backend.signIn({ id: USER_ID, phone: '+5355550199' });
  serverRide = null;
  ridesReadDropped = false;
  serverVersion = 100;
  __resetStatusTransitionBuffer();
  __resetVersionedRpcs();
  await __resetPendingTripStep();
  useDriverRideStore.getState().reset();
  // The store lives as long as the app; each test starts as a fresh app.
  const { lastActiveVersion, applySeq } = useDriverRideStore.getInitialState();
  useDriverRideStore.setState({
    acceptingOffer: null, offerNotices: {}, offerFailure: null, closeClaims: {}, queuedFinish: null,
    incomingRequests: [], dismissedRequests: {}, activeTrip: null, isAdvancing: false,
    lastActiveVersion, applySeq,
  });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });
  useAuthStore.setState({ user: { id: USER_ID, full_name: 'QA Triciclo', role: 'driver' } as never });
  useDriverStore.setState({
    profile: { id: DRIVER_ID, user_id: USER_ID, status: 'approved', is_online: true, rating_avg: 5 } as never,
    isOnline: true,
  } as never);

  backend.onPath('/rest/v1/rpc/driver_heartbeat', () => json(null));
  backend.onPath('/rest/v1/rpc/check_accept_ride_eligibility', () => json(true));
  backend.onPath('/rest/v1/rides', (req) => {
    if (ridesReadDropped) return dropped();
    return serverRide ? restRowsResponse(req, [serverRide]) : emptyRestResponse(req);
  });
});

// ---------------------------------------------------------------------------------------------
describe('accept with no connection (TG-96 point 1)', () => {
  function offer(): void {
    useDriverRideStore.getState().addRequest(rideRow({
      status: 'searching',
      driver_id: null,
      offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
    } as Partial<Ride>));
  }

  it('keeps the card, says the offer is still there, and logs the real reason', async () => {
    const logError = vi.spyOn(logger, 'error');
    const logWarn = vi.spyOn(logger, 'warn');
    backend.onPath('/rest/v1/rpc/accept_ride_v2', dropped);
    ridesReadDropped = true;
    offer();
    await renderScreen(Harness);

    await press(getButton(ACCEPT));

    expect(rpc('accept_ride_v2')).toHaveLength(1);
    expect(queryAllButtons(ACCEPT)).toHaveLength(1);
    expect(useDriverRideStore.getState().incomingRequests.map((r) => r.id)).toEqual([RIDE_ID]);
    expect(screenStatus()).toBeNull();
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      text1: tr('common.accept_offline_title', { ns: 'driver' }),
      text2: tr('common.accept_offline_body', { ns: 'driver' }),
    }));
    // Never the false reason the old fallback showed.
    expect(toastTexts()).not.toContain(tr('common.ride_already_accepted', { ns: 'driver' }));
    const logged = JSON.stringify([...logError.mock.calls, ...logWarn.mock.calls]);
    expect(logged).toContain('Network request failed');
    expect(logged).not.toContain('[object Object]');
  });

  it('keeps the unconfirmed notice after the toast and same-window redelivery', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/rpc/accept_ride_v2', dropped);
    ridesReadDropped = true;
    offer();
    const original = useDriverRideStore.getState().incomingRequests[0]!;
    await renderScreen(Harness);
    await press(getButton(ACCEPT));
    await advance(7000);
    await act(async () => { useDriverRideStore.getState().removeRequest(RIDE_ID); });
    await act(async () => { useDriverRideStore.getState().addRequest(original); });
    expect(screenText()).toContain('No pudimos confirmar que aceptaste esta oferta.');
    expect(rpc('accept_ride_v2')).toHaveLength(1);
  });

  it('disables a known offline accept with its reason and never queues it on reconnect', async () => {
    await act(async () => { for (const fn of net.listeners) fn({ isConnected: true, isInternetReachable: false }); });
    offer();
    await renderScreen(Harness);
    expect(isDisabled(getButton(ACCEPT))).toBe(true);
    expect(screenText()).toContain('Necesitas conexión para continuar.');
    await press(getButton(ACCEPT));
    expect(rpc('accept_ride_v2')).toHaveLength(0);
    await act(async () => { for (const fn of net.listeners) fn({ isConnected: true, isInternetReachable: true }); });
    expect(rpc('accept_ride_v2')).toHaveLength(0);
  });

  it('identifies a renewed window and checks assignment before permitting another accept', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', dropped);
    ridesReadDropped = true;
    offer();
    await renderScreen(Harness);
    await press(getButton(ACCEPT));
    await act(async () => { useDriverRideStore.getState().addRequest(rideRow({ status: 'searching', driver_id: null, offer_expires_at: new Date(Date.now() + 90_000).toISOString() } as Partial<Ride>)); });
    expect(screenText()).toContain('Recibiste otra oferta para el mismo viaje.');
    ridesReadDropped = false;
    serverRide = rideRow({ status: 'accepted' });
    await press(getButton(ACCEPT));
    expect(rpc('accept_ride_v2')).toHaveLength(1);
    expect(screenStatus()).toBe('accepted');
  });

  it('a stalled accept never extends the server offer clock', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/rpc/accept_ride_v2', never);
    ridesReadDropped = true;
    offer();
    await renderScreen(Harness);
    await press(getButton(ACCEPT));
    await advance(61_000);
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(rpc('accept_ride_v2')).toHaveLength(1);
    expect(screenStatus()).toBeNull();
  });

  it('keeps a localized definitive refusal for Home after the card leaves', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => json({ success: false, error: 'ride_already_taken' }));
    offer();
    await renderScreen(Harness);
    await press(getButton(ACCEPT));
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(useDriverRideStore.getState().offerFailure).toEqual({ driverId: DRIVER_ID, message: tr('common.ride_already_accepted', { ns: 'driver' }) });
  });

  it('says why when his vehicle no longer fits the ride, refused by a trigger (TG-478)', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => json(
      { code: 'P0001', message: 'En el vehículo elegido no caben…', details: 'vehicle_cannot_carry', hint: null }, { status: 400 }));
    offer();
    await renderScreen(Harness);
    await press(getButton(ACCEPT));
    expect(toastTexts()).toContain(tr('common.vehicle_cannot_carry', { ns: 'driver' }));
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(screenStatus()).toBeNull();
  });

  it('shows the trip when the dropped accept had landed on the server', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', dropped);
    serverRide = rideRow({ status: 'accepted' });
    offer();
    await renderScreen(Harness);

    await press(getButton(ACCEPT));

    expect(screenStatus()).toBe('accepted');
    expect(useDriverRideStore.getState().incomingRequests).toHaveLength(0);
    expect(toastTexts()).not.toContain(tr('common.accept_offline_title', { ns: 'driver' }));
  });

  it('a second tap during a slow accept sends nothing more (TG-96 point 4)', async () => {
    let answer: (r: Response) => void = () => {};
    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => new Promise<Response>((resolve) => { answer = resolve; }));
    offer();
    await renderScreen(Harness);

    await press(getButton(ACCEPT));
    await press(queryAllButtons(/Aceptando/)[0] ?? getButton(ACCEPT));
    serverRide = rideRow({ status: 'accepted' });
    answer(json({ success: true }));
    await flush();
    await flush();

    expect(rpc('accept_ride_v2')).toHaveLength(1);
    expect(screenStatus()).toBe('accepted');
  });
});

// ---------------------------------------------------------------------------------------------
describe('trip steps with no connection (TG-96 points 2 and 3)', () => {
  it('"Voy en camino" and "Llegué" keep the screen where the server is, and say so', async () => {
    onStep(dropped);
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('accepted');
    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('accepted');

    const notice = tr('trip.step_not_sent_title', { ns: 'driver' });
    expect(toastTexts().filter((t) => t === notice)).toHaveLength(2);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      text1: notice,
      text2: tr('trip.step_not_sent_body', { ns: 'driver' }),
    }));
    // Nothing waits to be replayed later as a jump the server rejects (point 3).
    expect(getPendingTransitionCount()).toBe(0);
    // Both taps asked for the next step from where the server is.
    expect(stepCalls().map((r) => (r.body as { p_new_status: string }).p_new_status))
      .toEqual(['driver_en_route', 'driver_en_route']);
  });

  it('a dropped "Iniciar viaje" is sent again on its own when the line is back, the screen moving only then', async () => {
    // The server's pickup_at ends the wait the passenger pays: a step that waited for a second
    // tap would bill that time. The resend is silent: one notice, then the normal confirmation.
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('arrived_at_pickup');
    await advance(30_000);
    expect(screenStatus()).toBe('arrived_at_pickup');
    online = true;
    await advance(30_000);

    expect(screenStatus()).toBe('in_progress');
    expect(stepCalls().map((r) => (r.body as { p_new_status: string }).p_new_status))
      .toEqual(['in_progress', 'in_progress', 'in_progress']);
    expect(toastTexts().filter((t) => t === tr('trip.step_not_sent_title', { ns: 'driver' }))).toHaveLength(1);
    expect(toastTexts()).toContain('Viaje iniciado');
  });

  it('the automatic resend stops once the trip is no longer where the tap left it', async () => {
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    // Support or the trip poll moved the trip on meanwhile.
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', pickup_at: new Date().toISOString(), version: 2 } as Partial<Ride>));
    });
    online = true;
    await advance(60_000);

    expect(stepCalls()).toHaveLength(1);
    expect(screenStatus()).toBe('in_progress');
  });

  it('a server refusal is shown even when the trip is no longer active', async () => {
    onStep(() => json(
      { code: 'P0001', message: 'Forbidden', details: null, hint: null },
      { status: 400 },
    ));
    serverRide = null;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));

    expect(screenStatus()).toBe('accepted');
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: 'Forbidden' }));
  });

  it('a step of a trip reset while it travelled does not free the next trip\'s button', async () => {
    const answers = new Map<string, (r: Response) => void>();
    onStep((req) => new Promise<Response>((resolve) => {
      answers.set((req.body as { p_ride_id: string }).p_ride_id, resolve);
    }));
    const OTHER = '55555555-5555-4555-8555-555555555555';
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ id: OTHER, status: 'driver_en_route' }));
    });
    await press(getButton(NEXT_STEP));
    answers.get(RIDE_ID)!(stepOk());
    await flush();
    await flush();

    // The old trip's answer neither frees this trip's button nor confirms on its screen.
    expect(useDriverRideStore.getState().isAdvancing).toBe(true);
    expect(toastTexts()).not.toContain('Llegaste al pasajero');
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);

    answers.get(OTHER)!(stepOk());
    await flush();
    await flush();
    expect(screenStatus()).toBe('arrived_at_pickup');
    expect(useDriverRideStore.getState().isAdvancing).toBe(false);
  });

  it('when the network comes back, the next tap moves the screen one step', async () => {
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    online = true;
    await press(getButton(NEXT_STEP));

    expect(screenStatus()).toBe('driver_en_route');
  });
});

// ---------------------------------------------------------------------------------------------
describe('no answer in time (TG-76)', () => {
  it('"Llegué" with no answer in 20 s shows the arrival the server already has', async () => {
    vi.useFakeTimers();
    onStep(never);
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('driver_en_route');
    serverRide = rideRow({ status: 'arrived_at_pickup', version: 2 } as Partial<Ride>);
    await advance(20_000);

    expect(screenStatus()).toBe('arrived_at_pickup');
    expect(stepCalls()).toHaveLength(1);
    // The same confirmation as a direct answer (the key has no catalog entry: its defaultValue).
    expect(toastTexts()).toContain('Llegaste al pasajero');
    expect(toastTexts()).not.toContain(tr('trip.step_not_sent_title', { ns: 'driver' }));
  });

  it('"Llegué" with no answer, and not on the server: the screen stays and says so', async () => {
    vi.useFakeTimers();
    onStep(never);
    serverRide = rideRow({ status: 'driver_en_route' });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await advance(20_000);

    expect(screenStatus()).toBe('driver_en_route');
    expect(toastTexts()).toContain(tr('trip.step_not_sent_title', { ns: 'driver' }));
  });

  it('a step that answers in 10 s, tapped twice, is sent once (TG-96 point 4)', async () => {
    vi.useFakeTimers();
    onStep(() => new Promise<Response>((resolve) => {
      setTimeout(() => resolve(stepOk()), 10_000);
    }));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await press(getButton(NEXT_STEP));
    await advance(10_000);

    expect(stepCalls()).toHaveLength(1);
    expect(screenStatus()).toBe('arrived_at_pickup');
  });

  it('"Terminar" with no answer in 25 s shows the trip the server completed, without a second call', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/rpc/driver_finish_ride', never);
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);

    await press(getButton(FINISH));
    serverRide = rideRow({
      status: 'completed',
      final_fare_cup: 2600,
      cash_amount_cup: 2600,
      completed_at: new Date().toISOString(),
      version: 2,
    } as Partial<Ride>);
    await advance(25_000);

    expect(screenStatus()).toBe('completed');
    expect(useDriverRideStore.getState().activeTrip?.final_fare_cup).toBe(2600);
    expect(rpc('driver_finish_ride')).toHaveLength(1);
    expect(toastTexts()).not.toContain(tr('trip.finish_offline', { ns: 'driver' }));
  });

  it('"Terminar" with no answer, not completed on the server: "Sin conexión" as before', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/rpc/driver_finish_ride', never);
    serverRide = rideRow({ status: 'in_progress' });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);

    await press(getButton(FINISH));
    await advance(25_000);

    expect(screenStatus()).toBe('in_progress');
    expect(getPendingRideCloses(DRIVER_ID)).toEqual([expect.objectContaining({ rideId: RIDE_ID, phase: 'checking' })]);
    expect(rpc('driver_finish_ride')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('an answer that comes after the screen moved on (cross-review round 1, B1)', () => {
  const older = (ms: number) => new Date(Date.now() - ms).toISOString();

  /** Holds the next rides read until the test answers it. */
  function holdRidesRead(): { answer: (ride: Ride) => void } {
    let release: ((ride: Ride) => void) | null = null;
    backend.onPath('/rest/v1/rides', (req) => new Promise<Response>((resolve) => {
      release = (ride) => resolve(restRowsResponse(req, [ride]));
    }));
    return { answer: (ride) => release!(ride) };
  }

  it('a late read-back of "Llegué" does not move a trip already in progress back', async () => {
    onStep(dropped);
    const read = holdRidesRead();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route', updated_at: older(5_000) } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    // The sync when the app comes back put the server's later status on screen meanwhile.
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', updated_at: new Date().toISOString(), version: 3 } as Partial<Ride>));
    });
    read.answer(rideRow({ status: 'arrived_at_pickup', updated_at: older(1_000), version: 2 } as Partial<Ride>));
    await flush();
    await flush();

    expect(screenStatus()).toBe('in_progress');
    // The confirmation says what stays on screen, not the arrival.
    expect(toastTexts()).not.toContain('Llegaste al pasajero');
    expect(toastTexts()).toContain(tr('trip.trip_updated_title', { ns: 'driver' }));
    expect(useDriverRideStore.getState().isAdvancing).toBe(false);
  });

  it('a late read-back does not bring back a trip that already finished', async () => {
    onStep(dropped);
    const read = holdRidesRead();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'completed', updated_at: new Date().toISOString(), version: 3 } as Partial<Ride>));
    });
    read.answer(rideRow({ status: 'arrived_at_pickup', updated_at: older(1_000), version: 2 } as Partial<Ride>));
    await flush();
    await flush();

    expect(screenStatus()).toBe('completed');
    expect(toastTexts()).not.toContain('Llegaste al pasajero');
    expect(toastTexts()).not.toContain(tr('trip.trip_updated_title', { ns: 'driver' }));
  });

  it('a slow answer of the step itself does not move a trip already in progress back', async () => {
    let answer: ((r: Response) => void) | null = null;
    onStep(() => new Promise<Response>((resolve) => { answer = resolve; }));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', updated_at: new Date().toISOString(), version: 3 } as Partial<Ride>));
    });
    answer!(json({ success: true, ride_version: 2, ride_status: 'arrived_at_pickup' }));
    await flush();
    await flush();

    expect(screenStatus()).toBe('in_progress');
    expect(toastTexts()).not.toContain('Llegaste al pasajero');
  });

  it('the sync when the app comes back takes a ride the server gave back at "accepted" (cross-review round 2)', async () => {
    // 00686: a ride released for silence and reclaimed by the same driver restarts at accepted. The
    // screen still shows the step it had 13 minutes ago; the next tap has to go from accepted.
    function InitHarness() {
      useDriverRideInit();
      return <Harness />;
    }
    useAuthStore.setState({ isInitialized: true } as never);
    onStep(() => stepOk());
    serverRide = rideRow({ status: 'accepted', updated_at: new Date().toISOString(), version: 2 } as Partial<Ride>);
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route', updated_at: older(13 * 60_000) } as Partial<Ride>));
    await renderScreen(InitHarness);
    await flush();
    await flush();

    expect(screenStatus()).toBe('accepted');
    await press(getButton(NEXT_STEP));
    expect(stepCalls().map((r) => (r.body as { p_new_status: string }).p_new_status))
      .toEqual(['driver_en_route']);
    expect(screenStatus()).toBe('driver_en_route');
  });

  function InitAndTrip() {
    useDriverRideInit();
    return <Harness />;
  }

  it('a sync answer that left before the driver\'s own step landed does not undo it (extra cycle)', async () => {
    useAuthStore.setState({ isInitialized: true } as never);
    onStep(() => stepOk());
    const read = holdRidesRead();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(InitAndTrip);

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('driver_en_route');
    read.answer(rideRow({ status: 'accepted' }));
    await flush();
    await flush();

    expect(screenStatus()).toBe('driver_en_route');
  });

  it('a sync answer that left before the trip was completed does not bring it back (extra cycle)', async () => {
    useAuthStore.setState({ isInitialized: true } as never);
    const read = holdRidesRead();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(InitAndTrip);

    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({
        status: 'completed', final_fare_cup: 2600, completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        version: 2,
      } as Partial<Ride>));
    });
    read.answer(rideRow({ status: 'accepted' }));
    await flush();
    await flush();

    expect(screenStatus()).toBe('completed');
  });

  it('a sync answer that left before the summary was closed does not bring the trip back (fifth round)', async () => {
    useAuthStore.setState({ isInitialized: true } as never);
    const read = holdRidesRead();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted' }));
    await renderScreen(InitAndTrip);

    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({
        status: 'completed', final_fare_cup: 2600, completed_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        version: 2,
      } as Partial<Ride>));
    });
    await press(getButton(CLOSE_SUMMARY));
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    read.answer(rideRow({ status: 'accepted' }));
    await flush();
    await flush();

    expect(useDriverRideStore.getState().activeTrip).toBeNull();
  });

  it('a 5 s poll answer that left before two steps landed does not move the screen back (fifth round)', async () => {
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    onStep(() => stepOk());
    serverRide = rideRow({ status: 'driver_en_route', updated_at: older(60_000) } as Partial<Ride>);
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route', updated_at: older(60_000) } as Partial<Ride>));
    await renderScreen(InitAndTrip);
    await flush();

    // Hold the poll's read of the active trip; the steps' own small reads of the ride still answer.
    let answerPoll: ((ride: Ride) => void) | null = null;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!req.path.includes('driver_id=eq.')) return restRowsResponse(req, [serverRide!]);
      return new Promise<Response>((resolve) => {
        answerPoll ??= (ride) => resolve(restRowsResponse(req, [ride]));
      });
    });
    const read = { answer: (ride: Ride) => answerPoll!(ride) };
    await advance(5_000);
    expect(answerPoll).not.toBeNull();
    // While the poll's read travels, "Llegué" and "Iniciar viaje" land.
    await press(getButton(NEXT_STEP));
    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('in_progress');
    // The read left after "Llegué" landed and before "Iniciar viaje" did.
    read.answer(rideRow({ status: 'arrived_at_pickup', updated_at: new Date().toISOString(), version: 101 } as Partial<Ride>));
    await flush();
    await flush();

    expect(screenStatus()).toBe('in_progress');
  });
});

// ---------------------------------------------------------------------------------------------
describe('a dropped step survives the screen going away (cross-review round 1, B2)', () => {
  it('is sent again after the trip screen is unmounted and mounted again', async () => {
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    const first = await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('arrived_at_pickup');
    await first.unmount();
    await renderScreen(Harness);
    online = true;
    await advance(60_000);

    expect(stepCalls()).toHaveLength(2);
    expect(screenStatus()).toBe('in_progress');
    expect(toastTexts()).toContain('Viaje iniciado');
  });

  it('is sent again after the app restarts, once the trip is loaded from the server', async () => {
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    const first = await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await first.unmount();
    // A restart: nothing in memory, the step only in AsyncStorage, the trip loads again.
    __forgetPendingTripStepInMemory();
    useDriverRideStore.getState().reset();
    await renderScreen(Harness);
    online = true;
    await advance(1_000);
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    });
    await advance(30_000);

    expect(stepCalls().map((r) => (r.body as { p_new_status: string }).p_new_status))
      .toEqual(['in_progress', 'in_progress']);
    expect(screenStatus()).toBe('in_progress');
  });

  it('after a restart, nothing is sent when the server already has the trip further along', async () => {
    vi.useFakeTimers();
    onStep(dropped);
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    const first = await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await first.unmount();
    __forgetPendingTripStepInMemory();
    useDriverRideStore.getState().reset();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await advance(60_000);

    expect(stepCalls()).toHaveLength(1);
    expect(screenStatus()).toBe('in_progress');
  });

  it('a late answer of another trip\'s step does not drop this trip\'s pending step (extra cycle)', async () => {
    vi.useFakeTimers();
    const OTHER = '55555555-5555-4555-8555-555555555555';
    let answerA: ((r: Response) => void) | null = null;
    let online = false;
    onStep((req) => {
      if ((req.body as { p_ride_id: string }).p_ride_id === RIDE_ID) {
        return new Promise<Response>((resolve) => { answerA = resolve; });
      }
      return online ? stepOk() : dropped();
    });
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ id: OTHER, status: 'arrived_at_pickup' }));
    });
    await press(getButton(NEXT_STEP));
    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(OTHER);

    answerA!(stepOk());
    await flush();
    await flush();
    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(OTHER);

    online = true;
    await advance(30_000);
    expect(screenStatus()).toBe('in_progress');
    expect(stepCalls(OTHER)).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// The three cases the fifth review round reproduced on the first design (788db5bb). Each answer
// carries the ride's version; the screen applies only an answer newer than the last one it applied.
describe('late answers against a newer screen (redesign: the ride version)', () => {
  const OTHER = '55555555-5555-4555-8555-555555555555';

  it('a late read-back of a dropped accept does not replace the ride that came on screen meanwhile', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', dropped);
    let answerRead: ((ride: Ride) => void) | null = null;
    backend.onPath('/rest/v1/rides', (req) => new Promise<Response>((resolve) => {
      answerRead ??= (ride) => resolve(restRowsResponse(req, [ride]));
    }));
    useDriverRideStore.getState().addRequest(rideRow({
      status: 'searching', driver_id: null, offer_expires_at: new Date(Date.now() + 60_000).toISOString(),
    } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(ACCEPT));
    expect(answerRead).not.toBeNull();
    // Support assigned another ride meanwhile, and the sync put it on screen.
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(rideRow({ id: OTHER, status: 'accepted', version: 20 } as Partial<Ride>));
    });
    answerRead!(rideRow({ status: 'accepted', version: 10 } as Partial<Ride>));
    await flush();
    await flush();

    expect(useDriverRideStore.getState().activeTrip?.id).toBe(OTHER);
  });

  it('a late resend answered for the home screen does not free the button of the trip screen\'s step', async () => {
    vi.useFakeTimers();
    function HomeScreenHooks() {
      useDriverRideActions();
      return null;
    }
    const held: Record<string, ((r: Response) => void)[]> = {};
    let firstCall = true;
    onStep((req) => {
      const id = (req.body as { p_ride_id: string }).p_ride_id;
      if (id === RIDE_ID && firstCall) {
        firstCall = false;
        return dropped();
      }
      return new Promise<Response>((resolve) => { (held[id] ??= []).push(resolve); });
    });
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
    // The home screen mounts its hook first, the trip screen second, as in the app.
    await renderScreen(HomeScreenHooks);
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await advance(30_000);
    expect(held[RIDE_ID] ?? []).toHaveLength(1);
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ id: OTHER, status: 'arrived_at_pickup', version: 30 } as Partial<Ride>));
    });
    await press(getButton(NEXT_STEP));
    held[RIDE_ID]![0]!(json({ success: true, ride_version: 6, ride_status: 'in_progress' }));
    await flush();
    await flush();

    expect(useDriverRideStore.getState().isAdvancing).toBe(true);
    await press(getButton(NEXT_STEP));
    expect(stepCalls(OTHER)).toHaveLength(1);
  });

  it('a step is kept across the app dying while its read-back travels, and sent again', async () => {
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? json({ success: true, ride_version: 9, ride_status: 'in_progress' }) : never()));
    backend.onPath('/rest/v1/rides', never);
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
    const first = await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    // No answer in 20 s: the read-back starts, and hangs too.
    await advance(20_000);
    // The process dies here: nothing of it runs again (its timers are gone), and it starts again
    // with the trip loaded from the server.
    await first.unmount();
    vi.clearAllTimers();
    __forgetPendingTripStepInMemory();
    useDriverRideStore.getState().reset();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);
    online = true;
    await advance(60_000);

    expect(stepCalls()).toHaveLength(2);
    expect(screenStatus()).toBe('in_progress');
  });
});

// ---------------------------------------------------------------------------------------------
// Found by the dispatch and money review of the redesign (2026-12-09).
describe('the step\'s own answer is not the whole ride (area review)', () => {
  function InitAndTrip() {
    useDriverRideInit();
    return <Harness />;
  }

  it('"Llegué": the trip poll brings the arrival time the server wrote with the step', async () => {
    // The wait timer and "El pasajero no apareció" need driver_arrived_at.
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    const arrivedAt = new Date().toISOString();
    serverRide = rideRow({ status: 'driver_en_route', version: 5 } as Partial<Ride>);
    onStep(() => {
      serverRide = rideRow({ status: 'arrived_at_pickup', driver_arrived_at: arrivedAt, version: 6 } as Partial<Ride>);
      return json({ success: true, ride_version: 6, ride_status: 'arrived_at_pickup' });
    });
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(InitAndTrip);
    await flush();

    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('arrived_at_pickup');
    await advance(5_000);

    expect(useDriverRideStore.getState().activeTrip?.driver_arrived_at).toBe(arrivedAt);
    // The same state of the trip: nothing to announce.
    expect(toastTexts()).not.toContain(tr('trip.trip_updated_title', { ns: 'driver' }));
  });

  it('"Iniciar viaje": a fare the rider changed just before the step reaches the screen', async () => {
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    serverRide = rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>);
    onStep(() => {
      serverRide = rideRow({
        status: 'in_progress', estimated_fare_cup: 4100, pickup_at: new Date().toISOString(), version: 7,
      } as Partial<Ride>);
      return json({ success: true, ride_version: 7, ride_status: 'in_progress' });
    });
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(InitAndTrip);
    await flush();

    await press(getButton(NEXT_STEP));
    await advance(5_000);

    expect(useDriverRideStore.getState().activeTrip?.estimated_fare_cup).toBe(4100);
    expect(useDriverRideStore.getState().activeTrip?.pickup_at).toBeTruthy();
  });
});

describe('other cases of the area review', () => {
  const at = (hours: number) => new Date(Date.UTC(2026, 11, 9, 20 + hours, 0, 0));
  function InitAndTrip() {
    useDriverRideInit();
    return <Harness />;
  }

  it('on a server without 00731, a poll that left before "Llegué" landed does not move the screen back', async () => {
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    const noVersion = (o: Partial<Ride>) => rideRow({ ...o, version: undefined } as Partial<Ride>);
    backend.onPath('/rest/v1/rpc/update_ride_status_v2', () => json({ success: true }));
    backend.onPath('/rest/v1/rpc/update_ride_status_versioned', () => json(
      { code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 },
    ));
    serverRide = noVersion({ status: 'driver_en_route' });
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(InitAndTrip);
    await flush();
    let answerPoll: (() => void) | null = null;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!req.path.includes('driver_id=eq.')) return restRowsResponse(req, [serverRide!]);
      return new Promise<Response>((resolve) => {
        answerPoll ??= () => resolve(restRowsResponse(req, [noVersion({ status: 'driver_en_route' })]));
      });
    });

    await advance(5_000);
    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('arrived_at_pickup');
    answerPoll!();
    await flush();
    await flush();

    expect(screenStatus()).toBe('arrived_at_pickup');
    expect(toastTexts()).not.toContain(tr('trip.trip_updated_title', { ns: 'driver' }));
  });

  it('"Terminar": on a line of 2.5 s per request the read-back still finds the completed trip', async () => {
    vi.useFakeTimers();
    const slow = (r: () => Response) => new Promise<Response>((resolve) => { setTimeout(() => resolve(r()), 2_500); });
    backend.onPath('/rest/v1/rpc/driver_finish_ride', never);
    backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => slow(() => json([{ user_id: USER_ID }])));
    backend.onPath('/rest/v1/users', (req) => slow(() => emptyRestResponse(req)));
    backend.onPath('/rest/v1/vehicles', (req) => slow(() => emptyRestResponse(req)));
    backend.onPath('/rest/v1/rides', (req) => slow(() => restRowsResponse(req, [rideRow({
      status: 'completed', final_fare_cup: 2600, cash_amount_cup: 2600, completed_at: new Date().toISOString(), version: 2,
    } as Partial<Ride>)])));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);

    await press(getButton(FINISH));
    await advance(25_000);
    await advance(8_500);

    expect(screenStatus()).toBe('completed');
    expect(toastTexts()).not.toContain(tr('trip.finish_offline', { ns: 'driver' }));
  });

  it('"Terminar" tapped while a dropped step is being sent again runs right after it', async () => {
    vi.useFakeTimers();
    let calls = 0;
    onStep(() => (++calls === 1 ? dropped() : never()));
    ridesReadDropped = true;
    backend.onPath('/rest/v1/rpc/driver_finish_ride', () => json({
      status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2600, payment_method: 'cash',
      cash_amount_cup: 2600, wallet_amount_cup: 0, ride_version: 9, ride_status: 'completed',
    }));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await advance(30_000);
    expect(useDriverRideStore.getState().isAdvancing).toBe(true);
    await press(getButton(FINISH));
    expect(rpc('driver_finish_ride')).toHaveLength(0);
    await advance(10_000);
    await flush();

    expect(rpc('driver_finish_ride')).toHaveLength(1);
    expect(screenStatus()).toBe('completed');
  });

  it('a phone clock set back an hour does not stop the automatic resend', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(at(1));
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    vi.setSystemTime(at(0));
    online = true;
    await advance(60_000);

    expect(screenStatus()).toBe('in_progress');
  });

  it('a trip whose row could not be read stays on screen until it can, then shows how it ended', async () => {
    // Support finished the ride; the poll sees no active trip and the read that says why drops.
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    serverRide = rideRow({ status: 'arrived_at_destination', version: 5 } as Partial<Ride>);
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(InitAndTrip);
    await flush();
    let rowReadDropped = true;
    const completed = rideRow({
      status: 'completed', final_fare_cup: 2600, cash_amount_cup: 2600, completed_at: new Date().toISOString(), version: 6,
    } as Partial<Ride>);
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('driver_id=eq.')) return emptyRestResponse(req);
      return rowReadDropped ? dropped() : restRowsResponse(req, [completed]);
    });

    await advance(5_000);
    expect(screenStatus()).toBe('arrived_at_destination');
    rowReadDropped = false;
    await advance(5_000);

    expect(screenStatus()).toBe('completed');
    expect(useDriverRideStore.getState().activeTrip?.final_fare_cup).toBe(2600);
  });

  it('"El pasajero ya llegó" with no line is sent again with the driver\'s confirmation', async () => {
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    const first = await renderScreen(Harness);

    await press(getButton(FINISH_HERE));
    // Also after a restart: the confirmation is kept with the step.
    await first.unmount();
    __forgetPendingTripStepInMemory();
    await renderScreen(Harness);
    online = true;
    await advance(60_000);

    expect(stepCalls().map((r) => (r.body as { p_confirm_far?: boolean }).p_confirm_far)).toEqual([true, true]);
    expect(screenStatus()).toBe('arrived_at_destination');
  });

  it.each([
    ['the API cannot reach the database', { code: 'PGRST002', message: 'Could not query the database for the schema cache. Retrying.', details: null, hint: null }, 503],
    ['the gateway has no answer from the API', { message: 'error code: 522' }, 522],
  ])('a step while %s is kept and sent again, with no raw server text', async (_name, body, status) => {
    vi.useFakeTimers();
    let up = false;
    onStep(() => (up ? stepOk() : json(body, { status })));
    serverRide = rideRow({ status: 'arrived_at_pickup' });
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(toastTexts()).toContain(tr('trip.step_not_sent_title', { ns: 'driver' }));
    expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain(body.message);
    up = true;
    await advance(60_000);

    expect(screenStatus()).toBe('in_progress');
  });

  it('a dropped "Iniciar viaje" is not sent from the dropoff: it would bill the trip as waiting', async () => {
    // The server sets pickup_at when the step arrives. At the dropoff the app offers "Ya terminé
    // el viaje", which takes the start of the trip from the GPS trail.
    vi.useFakeTimers();
    let online = false;
    onStep(() => (online ? stepOk() : dropped()));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    useLocationStore.getState().setLocation(23.1436, -82.3815, null);
    online = true;
    await advance(90_000);
    expect(stepCalls()).toHaveLength(1);

    // Away from the dropoff it goes as usual.
    useLocationStore.getState().setLocation(23.1352, -82.3597, null);
    await advance(60_000);
    expect(stepCalls()).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------------------------
// The three blockers and the reservation of round 1 of the redesign's cross-review (2026-12-10).
describe('cross-review of the redesign, round 1', () => {
  const OTHER = '55555555-5555-4555-8555-555555555555';
  const noVersion = (o: Partial<Ride>) => rideRow({ ...o, version: undefined } as Partial<Ride>);
  const notFound = () => json({ code: 'PGRST202', message: 'Could not find the function', details: null, hint: null }, { status: 404 });
  function InitAndTrip() {
    useDriverRideInit();
    return <Harness />;
  }
  /** Holds every step until the test answers it, in order. */
  function holdSteps(): ((r: Response) => void)[] {
    const held: ((r: Response) => void)[] = [];
    onStep(() => new Promise<Response>((resolve) => { held.push(resolve); }));
    return held;
  }

  it('B1: without 00731, a late step answer of a ride does not replace the ride that came on screen meanwhile', async () => {
    let answerA: ((r: Response) => void) | null = null;
    backend.onPath('/rest/v1/rpc/update_ride_status_versioned', notFound);
    backend.onPath('/rest/v1/rpc/update_ride_status_v2', () => new Promise<Response>((resolve) => { answerA = resolve; }));
    useDriverRideStore.getState().setActiveTrip(noVersion({ status: 'driver_en_route' }));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    expect(answerA).not.toBeNull();
    // Support released it and assigned another one; the sync put that one on screen.
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(noVersion({ id: OTHER, status: 'accepted' }), store.tripTicket());
    });
    answerA!(json({ success: true }));
    await flush();
    await flush();

    expect(useDriverRideStore.getState().activeTrip?.id).toBe(OTHER);
    expect(screenStatus()).toBe('accepted');
  });

  it('B2: the answer of an earlier attempt does not drop the step tapped after the same ride came back', async () => {
    vi.useFakeTimers();
    let online = false;
    const held: ((r: Response) => void)[] = [];
    onStep(() => {
      if (held.length === 0) return new Promise<Response>((resolve) => { held.push(resolve); });
      return online ? stepOk() : dropped();
    });
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    // Released for silence and given back (00686): the same ride, at accepted again.
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 9 } as Partial<Ride>));
    });
    await press(getButton(NEXT_STEP));
    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(RIDE_ID);

    held[0]!(json({ success: true, ride_version: 6, ride_status: 'driver_en_route' }));
    await flush();
    await flush();
    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(RIDE_ID);
    expect(screenStatus()).toBe('accepted');

    online = true;
    await advance(60_000);
    expect(screenStatus()).toBe('driver_en_route');
  });

  it('B2: a refusal of an earlier attempt does not drop it either', async () => {
    vi.useFakeTimers();
    let online = false;
    const held: ((r: Response) => void)[] = [];
    onStep(() => {
      if (held.length === 0) return new Promise<Response>((resolve) => { held.push(resolve); });
      return online ? stepOk() : dropped();
    });
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 9 } as Partial<Ride>));
    });
    await press(getButton(NEXT_STEP));
    vi.mocked(Toast.show).mockClear();
    held[0]!(json({ code: 'P0001', message: 'Forbidden', details: null, hint: null }, { status: 400 }));
    await flush();
    await flush();

    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(RIDE_ID);
    // It is about the trip as it was before: nothing to say on this one.
    expect(Toast.show).not.toHaveBeenCalled();
    online = true;
    await advance(60_000);
    expect(screenStatus()).toBe('driver_en_route');
  });

  it('a step answer older than the screen, with the ride back where the tap was, keeps the step to send again', async () => {
    // The ride was released and given back while the step's answer travelled, and a sync showed it:
    // the server is at accepted, so the step it once took is no longer there.
    vi.useFakeTimers();
    const held = holdSteps();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(NEXT_STEP));
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'accepted', version: 9 } as Partial<Ride>), store.tripTicket());
    });
    held[0]!(json({ success: true, ride_version: 6, ride_status: 'driver_en_route' }));
    await flush();
    await flush();
    expect(screenStatus()).toBe('accepted');

    onStep(() => json({ success: true, ride_version: 10, ride_status: 'driver_en_route' }));
    await advance(60_000);
    expect(screenStatus()).toBe('driver_en_route');
    expect(getPendingTripStep(DRIVER_ID)).toBeNull();
  });

  const STEP_KEY = `@tricigo/pending-trip-step:${DRIVER_ID}`;
  /** Controls the write of the pending step; every other key is stored as usual. */
  function controlStepWrite(mode: 'hold' | 'fail') {
    const original = AsyncStorage.setItem.bind(AsyncStorage);
    const waiting: (() => void)[] = [];
    const spy = vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
      if (key === STEP_KEY) {
        if (mode === 'fail') throw new Error('disk full');
        await new Promise<void>((resolve) => { waiting.push(resolve); });
      }
      return original(key, value);
    });
    return { finish: () => waiting.splice(0).forEach((r) => r()), restore: () => spy.mockRestore() };
  }

  it('B3: the step is on the phone before it is sent, so a process that dies right after still has it', async () => {
    vi.useFakeTimers();
    const write = controlStepWrite('hold');
    try {
      onStep(never);
      backend.onPath('/rest/v1/rides', never);
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
      const first = await renderScreen(Harness);

      await press(getButton(NEXT_STEP));
      expect(stepCalls()).toHaveLength(0);
      // The button is taken from the tap on, and a second tap sends nothing.
      expect(useDriverRideStore.getState().isAdvancing).toBe(true);
      await press(getButton(NEXT_STEP));
      write.finish();
      await flush();
      await flush();
      expect(stepCalls()).toHaveLength(1);

      // The process dies here: nothing else is written.
      await first.unmount();
      vi.clearAllTimers();
      __forgetPendingTripStepInMemory();
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
      onStep(() => json({ success: true, ride_version: 9, ride_status: 'in_progress' }));
      await renderScreen(Harness);
      await advance(60_000);

      expect(stepCalls()).toHaveLength(2);
      expect(screenStatus()).toBe('in_progress');
    } finally {
      write.restore();
    }
  });

  /** The question the app asks when the phone did not save the step, and its buttons. */
  function savedQuestion() {
    const calls = vi.mocked(Alert.alert).mock.calls.filter(([title]) => title === tr('trip.step_not_saved_title', { ns: 'driver' }));
    const pressIt = async (key: string) => {
      const button = calls[calls.length - 1]![2]!.find((b) => b.text === tr(key, { ns: 'driver' }));
      await act(async () => { button!.onPress?.(); });
      await flush();
      await flush();
    };
    return { count: calls.length, sendNow: () => pressIt('trip.step_not_saved_send'), wait: () => pressIt('trip.step_not_saved_wait') };
  }

  it('B3: a write that takes long sends nothing; once it finishes the step goes, and survives the process dying', async () => {
    vi.useFakeTimers();
    const write = controlStepWrite('hold');
    try {
      onStep(never);
      backend.onPath('/rest/v1/rides', never);
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
      const first = await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      await advance(2_000);
      // The driver is told, and the button is his again; nothing goes out, also not on its own.
      expect(savedQuestion().count).toBe(1);
      expect(useDriverRideStore.getState().isAdvancing).toBe(false);
      await savedQuestion().wait();
      await advance(60_000);
      expect(stepCalls()).toHaveLength(0);

      write.finish();
      await flush();
      await flush();
      expect(stepCalls()).toHaveLength(1);

      // The process dies here: nothing else is written.
      await first.unmount();
      vi.clearAllTimers();
      __forgetPendingTripStepInMemory();
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
      onStep(() => json({ success: true, ride_version: 9, ride_status: 'in_progress' }));
      await renderScreen(Harness);
      await advance(60_000);
      expect(stepCalls()).toHaveLength(2);
      expect(screenStatus()).toBe('in_progress');
    } finally {
      write.restore();
    }
  });

  it('B3: a phone with no space sends nothing on its own; the app saves it again and sends it when it can', async () => {
    vi.useFakeTimers();
    const write = controlStepWrite('fail');
    try {
      onStep(() => stepOk());
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      expect(savedQuestion().count).toBe(1);
      await advance(60_000);
      expect(stepCalls()).toHaveLength(0);
      expect(screenStatus()).toBe('arrived_at_pickup');
      // Asked once per tap, not on every attempt of the app.
      expect(savedQuestion().count).toBe(1);
    } finally {
      write.restore();
    }
    await advance(60_000);
    expect(stepCalls()).toHaveLength(1);
    expect(screenStatus()).toBe('in_progress');
  });

  it('B3: the driver can send it without saving: it goes at once, and again on its own while the app lives', async () => {
    vi.useFakeTimers();
    const write = controlStepWrite('fail');
    try {
      let online = false;
      onStep(() => (online ? stepOk() : dropped()));
      ridesReadDropped = true;
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup' }));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      expect(stepCalls()).toHaveLength(0);
      await savedQuestion().sendNow();
      expect(stepCalls()).toHaveLength(1);
      expect(toastTexts()).toContain(tr('trip.step_not_sent_title', { ns: 'driver' }));
      online = true;
      await advance(60_000);
      expect(stepCalls()).toHaveLength(2);
      expect(screenStatus()).toBe('in_progress');
    } finally {
      write.restore();
    }
  });

  it('B3: a step sent without saving is still saved as soon as the phone can, so a restart finds it', async () => {
    vi.useFakeTimers();
    const write = controlStepWrite('fail');
    try {
      onStep(dropped);
      ridesReadDropped = true;
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      await savedQuestion().sendNow();
      expect(stepCalls()).toHaveLength(1);
    } finally {
      write.restore();
    }
    const id = getPendingTripStep(DRIVER_ID)?.id;
    expect(id).toBeDefined();
    await advance(60_000);

    // The process dies: only what is on the phone is left.
    __forgetPendingTripStepInMemory();
    await loadPendingTripStep(DRIVER_ID);
    expect(getPendingTripStep(DRIVER_ID)?.id).toBe(id);
  });

  it('B3: an answer to that question after the trip moved on sends nothing', async () => {
    const write = controlStepWrite('fail');
    try {
      onStep(() => stepOk());
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      const question = savedQuestion();
      expect(question.count).toBe(1);
      await act(async () => {
        const store = useDriverRideStore.getState();
        store.applyServerTrip(rideRow({ status: 'arrived_at_pickup', version: 8 } as Partial<Ride>), store.tripTicket());
      });
      await question.sendNow();
      expect(stepCalls()).toHaveLength(0);
      expect(screenStatus()).toBe('arrived_at_pickup');
    } finally {
      write.restore();
    }
  });

  it('B3: nothing is sent when the trip moved on while the step was being stored', async () => {
    const write = controlStepWrite('hold');
    try {
      onStep(() => stepOk());
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      await act(async () => {
        const store = useDriverRideStore.getState();
        store.applyServerTrip(rideRow({ status: 'arrived_at_pickup', version: 8 } as Partial<Ride>), store.tripTicket());
      });
      write.finish();
      await flush();
      await flush();

      expect(stepCalls()).toHaveLength(0);
      expect(screenStatus()).toBe('arrived_at_pickup');
      expect(useDriverRideStore.getState().isAdvancing).toBe(false);
      expect(getPendingTripStep(DRIVER_ID)).toBeNull();
    } finally {
      write.restore();
    }
  });

  it('B2: two taps whose writes are still running are two steps: the first one, dropped, leaves the second', async () => {
    const write = controlStepWrite('hold');
    try {
      onStep(dropped);
      ridesReadDropped = true;
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 5 } as Partial<Ride>));
      await renderScreen(Harness);
      await press(getButton(NEXT_STEP));
      await act(async () => {
        useDriverRideStore.getState().reset();
        useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 9 } as Partial<Ride>));
      });
      await press(getButton(NEXT_STEP));
      const second = getPendingTripStep(DRIVER_ID)?.id;
      write.finish();
      await flush();
      write.finish();
      await flush();
      await flush();

      // The first tap sent nothing (its trip left the screen) and the second one is kept.
      expect(stepCalls()).toHaveLength(1);
      expect(getPendingTripStep(DRIVER_ID)?.id).toBe(second);
    } finally {
      write.restore();
    }
  });

  it('a step still travelling does not hold the button of the ride that replaced it, nor speak on it', async () => {
    const held = new Map<string, (r: Response) => void>();
    onStep((req) => new Promise<Response>((resolve) => { held.set((req.body as { p_ride_id: string }).p_ride_id, resolve); }));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));

    // Support released it and assigned another; the sync shows that one.
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ id: OTHER, status: 'in_progress', version: 20 } as Partial<Ride>), store.tripTicket());
    });
    expect(useDriverRideStore.getState().isAdvancing).toBe(false);
    await press(getButton(NEXT_STEP));
    expect(stepCalls(OTHER)).toHaveLength(1);

    // "Too far" for the first ride: the question about its pin is not for this one.
    held.get(RIDE_ID)!(json({ code: 'P0001', message: 'Estás a 900 m', details: 'too_far_for_bypass', hint: null }, { status: 400 }));
    await flush();
    await flush();
    expect(useDriverRideStore.getState().farPinPrompt).toBeNull();
    expect(getPendingTripStep(DRIVER_ID)?.rideId).toBe(OTHER);
    expect(useDriverRideStore.getState().isAdvancing).toBe(true);

    held.get(OTHER)!(json({ success: true, ride_version: 21, ride_status: 'arrived_at_destination' }));
    await flush();
    await flush();
    expect(screenStatus()).toBe('arrived_at_destination');
    expect(useDriverRideStore.getState().isAdvancing).toBe(false);
  });

  it('a "Terminar" that failed before the same ride came back says nothing on it', async () => {
    let fail: ((e: Error) => void) | null = null;
    backend.onPath('/rest/v1/rpc/driver_finish_ride', () => new Promise<Response>((_resolve, reject) => { fail = reject; }));
    ridesReadDropped = true;
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);

    await press(getButton(FINISH));
    expect(fail).not.toBeNull();
    await act(async () => {
      useDriverRideStore.getState().reset();
      useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'accepted', version: 9 } as Partial<Ride>));
    });
    fail!(new TypeError('Network request failed'));
    await flush();
    await flush();

    expect(toastTexts()).not.toContain(tr('trip.finish_offline', { ns: 'driver' }));
    expect(screenStatus()).toBe('accepted');
  });

  it('R1: a late empty read of the row does not clear a trip that came back meanwhile', async () => {
    vi.useFakeTimers();
    useAuthStore.setState({ isInitialized: true } as never);
    serverRide = rideRow({ status: 'driver_en_route', version: 5 } as Partial<Ride>);
    useDriverRideStore.getState().setActiveTrip(serverRide);
    await renderScreen(InitAndTrip);
    await flush();
    let answerRow: (() => void) | null = null;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('driver_id=eq.')) return emptyRestResponse(req);
      return new Promise<Response>((resolve) => { answerRow = () => resolve(emptyRestResponse(req)); });
    });

    await advance(5_000);
    expect(answerRow).not.toBeNull();
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'accepted', version: 7 } as Partial<Ride>), store.tripTicket());
    });
    answerRow!();
    await flush();
    await flush();

    expect(screenStatus()).toBe('accepted');
  });
});


describe('TG-65 driver exit', () => {
  it('clears a redispatched trip and open-trip cache, keeps the shift and applies the pause', async () => {
    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    useDriverRideStore.getState().setActiveTrip(rideRow());
    await rememberOpenTrip(DRIVER_ID, RIDE_ID);
    vi.mocked(demoteBgLocationToOnline).mockClear();
    backend.onPath('/rest/v1/rpc/driver_cancel_ride', () => json({ success: true, status: 'searching', redispatched: true,
      driver_cancellation: { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: until, needs_review: false } }));
    await renderScreen(Harness);
    await press(getButton('Cancelar viaje'));
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(await getOpenTrips(DRIVER_ID)).toEqual([]);
    expect(demoteBgLocationToOnline).toHaveBeenCalledWith(DRIVER_ID);
    expect(useDriverStore.getState().isOnline).toBe(true);
    expect(useOfferPauseStore.getState().pausedUntil).toBe(until);
  });
  it('keeps the trip when the server verdict changed', async () => {
    useDriverRideStore.getState().setActiveTrip(rideRow());
    backend.onPath('/rest/v1/rpc/driver_cancel_ride', () => json({ error: 'verdict_changed',kind: 'counted',pause_minutes: 15 }));
    await renderScreen(Harness); await press(getButton('Cancelar viaje'));
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_ID);
    expect(useDriverRideStore.getState().isDriverCanceling).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
describe('the rider\'s receipt (TG-3)', () => {
  it('"Ya terminé el viaje" asks for no receipt: the server mails the rider when the ride completes', async () => {
    // With the rider's e-mail readable, the old code went on to call send-email (with a
    // session, so send-email answered 401). Now nothing is asked for at all.
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ email: 'rider@example.com' }]));
    backend.onFunction('send-email', () => json({ success: true }));
    backend.onFunction('send-ride-receipt', () => json({ sent: true }));
    backend.onPath('/rest/v1/rpc/driver_finish_ride', () => json({
      status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2600, payment_method: 'cash',
      cash_amount_cup: 2600, wallet_amount_cup: 0, ride_version: 9, ride_status: 'completed',
    }));
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);

    await press(getButton(FINISH));
    await waitFor(() => expect(screenStatus()).toBe('completed'));
    await flush();

    expect(backend.calls('send-email')).toHaveLength(0);
    expect(backend.calls('send-ride-receipt')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
// TG-160: «Llegué» 260 m from the destination is gated; the sheet keeps the wait.
describe('a gated arrival waits for the passenger (TG-160)', () => {
  const Q = '5a2f6c1e-9b0d-4f7e-8a1c-2d3e4f5a6b7c';
  // 23.1436, -82.3815 is the dropoff; 0.00234° of latitude is about 260 m north of it.
  const AT_260_M = { latitude: 23.14594, longitude: -82.3815 };
  it('keeps the request UUID for the sheet, stays in progress, and sends no arrival or charge on its own', async () => {
    onStep(() => json({ success: false, gated: true, reason: 'pending_rider_confirmation', target: 'destination',
      threshold_m: 100, distance_m: 260, request_id: Q, requested_at: '2026-12-18T05:43:00Z', answer: 'pending',
      rejection_id: null, deadline: '2026-12-18T05:44:00Z', remaining_s: 60 }));
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    expect(screenStatus()).toBe('in_progress');
    expect(useDriverRideStore.getState().arrivalWait).toEqual({ rideId: useDriverRideStore.getState().activeTrip?.id,
      target: 'destination', requestId: Q, answer: 'pending', rejectionId: null, rideVersion: null,
      dropoff: { latitude: 23.1436, longitude: -82.3815 } });
    // Four simulated minutes later, past the 60 s of the server, nothing has been sent by a timer.
    const before = backend.requests.length;
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
    try {
      // Both readings come from the simulated clock, so the real time the test takes does not count.
      const startedAt = Date.now();
      for (let elapsed = 0; elapsed < 240_000; elapsed += 10_000) {
        await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
      }
      expect(Date.now() - startedAt).toBe(240_000);
    } finally {
      vi.useRealTimers();
    }
    expect(backend.requests.slice(before).filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
    expect(stepCalls()).toHaveLength(1);
  });

  const gated = () => json({ success: false, gated: true, reason: 'pending_rider_confirmation', target: 'destination',
    threshold_m: 100, distance_m: 260, request_id: Q, requested_at: '2026-12-18T05:43:00Z', answer: 'pending',
    rejection_id: null, deadline: '2026-12-18T05:44:00Z', remaining_s: 60 });
  // Taps at 0, 60, 180 and 300 s while the request waits, 260 m from the dropoff.
  async function tapFourTimes(): Promise<void> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'] });
    try {
      let at = 0;
      for (const t of [0, 60_000, 180_000, 300_000]) {
        await act(async () => { await vi.advanceTimersByTimeAsync(t - at); });
        at = t;
        await press(getButton(NEXT_STEP));
      }
    } finally {
      vi.useRealTimers();
    }
  }

  it('sends one arrival request for four taps while the passenger has not answered', async () => {
    onStep(gated);
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await tapFourTimes();
    expect(stepCalls()).toHaveLength(1);
    expect(screenStatus()).toBe('in_progress');
    expect(backend.requests.filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
  });

  it('sends the arrival again once the passenger confirmed the request', async () => {
    onStep(gated);
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'in_progress', version: 9, gps_override_request_id: Q, gps_override_target: 'destination',
        gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: '2026-12-18T05:43:30Z' } as Partial<Ride>), store.tripTicket());
    });
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
  });

  it('sends the arrival again once the driver is within 100 m of the dropoff', async () => {
    onStep(gated);
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    // 23.1436, -82.3815 is the dropoff; about 60 m north of it.
    await act(async () => { useLocationStore.setState({ latitude: 23.14414, longitude: -82.3815 }); });
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
  });

  // B1: beyond 500 m the server refuses with too_far_for_bypass and the far-pin confirmation opens.
  it('sends the arrival from beyond 500 m so too_far_for_bypass opens the far-pin confirmation', async () => {
    let answer: () => Response = gated;
    onStep(() => answer());
    useDriverRideStore.setState({ arrivalWait: null, farPinPrompt: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    // About 900 m north of the dropoff, the request still waiting for the passenger.
    answer = () => json({ code: 'P0001', message: 'Estás a 900 m del destino. Acércate más para confirmar.',
      details: 'too_far_for_bypass', hint: null }, { status: 400 });
    await act(async () => { useLocationStore.setState({ latitude: 23.15169, longitude: -82.3815 }); });
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
    expect((stepCalls()[1]!.body as { p_confirm_far?: boolean }).p_confirm_far).not.toBe(true);
    await waitFor(() => expect(useDriverRideStore.getState().farPinPrompt).not.toBeNull());
    expect(screenStatus()).toBe('in_progress');
    expect(backend.requests.filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
  });

  // Review B1: a wait gated before 00783 has no UUID. Once 00783 is there, the next tap must reach the
  // server, so it creates a request the passenger can answer; it never arrives or charges by itself.
  it('a legacy wait without a UUID lets the next tap create an identified request after 00783', async () => {
    let answer: () => Response = () => json({ success: false, gated: true, reason: 'pending_rider_confirmation',
      threshold_m: 100, distance_m: 260, requested_at: '2026-12-18T05:43:00Z' });
    onStep(() => answer());
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    expect(useDriverRideStore.getState().arrivalWait?.requestId).toBeNull();
    // 00783 is applied: the row now carries its columns, still without a request.
    const newShape = { gps_override_requested_at: '2026-12-18T05:43:00Z', gps_override_confirmed_at: null,
      gps_override_request_id: null, gps_override_target: null, gps_override_rejection_id: null, gps_override_rejected_at: null };
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'in_progress', version: 9, ...newShape } as Partial<Ride>), store.tripTicket());
    });
    expect(riderArrivalPrompt(useDriverRideStore.getState().activeTrip)).toEqual({ kind: 'none' });
    answer = gated;
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
    expect(useDriverRideStore.getState().arrivalWait?.requestId).toBe(Q);
    // The row the server then returns can be answered by the passenger.
    expect(riderArrivalPrompt({ ...useDriverRideStore.getState().activeTrip!, ...newShape,
      gps_override_request_id: Q, gps_override_target: 'destination' })).toEqual({ kind: 'pending', requestId: Q, target: 'destination' });
    expect(screenStatus()).toBe('in_progress');
    expect(backend.requests.filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
  });

  // Review B1 (a0eabd9d0): Q waits 260 m from the destination. A later row (version 99) corrects the
  // destination, and 00783 clears the request with it. The passenger has no question any more, so the
  // driver's next tap, still 100 to 500 m away, must reach the server and open a new request.
  it('a later row that changes the destination and clears Q lets the next tap open a new request', async () => {
    const Q2 = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
    let requestId = Q;
    onStep(() => json({ success: false, gated: true, reason: 'pending_rider_confirmation', target: 'destination',
      threshold_m: 100, distance_m: 260, request_id: requestId, requested_at: '2026-12-18T05:43:00Z', answer: 'pending',
      rejection_id: null, deadline: '2026-12-18T05:44:00Z', remaining_s: 60, ride_version: 12, ride_status: 'in_progress' }));
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress', version: 11 } as Partial<Ride>));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    expect(useDriverRideStore.getState().arrivalWait?.requestId).toBe(Q);
    // The corrected destination, about 260 m from the driver as well, and no request on the row.
    const cleared = { gps_override_requested_at: null, gps_override_confirmed_at: null, gps_override_request_id: null,
      gps_override_target: null, gps_override_rejection_id: null, gps_override_rejected_at: null };
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'in_progress', version: 99, dropoff_location: { latitude: 23.14828, longitude: -82.3815 },
        ...cleared } as Partial<Ride>), store.tripTicket());
    });
    expect(riderArrivalPrompt(useDriverRideStore.getState().activeTrip)).toEqual({ kind: 'none' });
    requestId = Q2;
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
    expect(useDriverRideStore.getState().arrivalWait?.requestId).toBe(Q2);
    // The row the server then returns asks the passenger about the new request.
    expect(riderArrivalPrompt({ ...useDriverRideStore.getState().activeTrip!, ...cleared, gps_override_requested_at: '2026-12-18T05:45:00Z',
      gps_override_request_id: Q2, gps_override_target: 'destination' })).toEqual({ kind: 'pending', requestId: Q2, target: 'destination' });
    expect(screenStatus()).toBe('in_progress');
    expect(backend.requests.filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
  });

  // B2: the rider consented to continue without GPS (driver_gps_status), and the GPS is lost.
  it('sends the arrival when the rider consented to continue without GPS and the position is unknown', async () => {
    let answer: () => Response = gated;
    onStep(() => answer());
    useDriverRideStore.setState({ arrivalWait: null });
    useLocationStore.setState({ latitude: AT_260_M.latitude, longitude: AT_260_M.longitude, heading: null });
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'in_progress' }));
    await renderScreen(Harness);
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(1);
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(rideRow({ status: 'in_progress', version: 9, driver_gps_status: 'rider_consented' } as Partial<Ride>),
        store.tripTicket());
      useLocationStore.setState({ latitude: null, longitude: null });
    });
    answer = () => json({ success: true, gated: false, new_status: 'arrived_at_destination', rider_consented_no_gps: true,
      ride_version: ++serverVersion, ride_status: 'arrived_at_destination' });
    await press(getButton(NEXT_STEP));
    expect(stepCalls()).toHaveLength(2);
    await waitFor(() => expect(screenStatus()).toBe('arrived_at_destination'));
    expect(backend.requests.filter((r) => /driver_manual_destination_arrival|complete_ride_and_pay|driver_finish_ride/.test(r.path))).toHaveLength(0);
  });
});
