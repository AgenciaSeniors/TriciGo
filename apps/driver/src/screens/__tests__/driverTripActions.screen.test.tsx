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
import { Pressable, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { logger } from '@tricigo/utils';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, queryAllButtons, renderScreen } from '@tricigo/screen-test/dom';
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
vi.mock('@react-native-community/netinfo', () => ({
  default: { addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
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
import { __forgetPendingTripStepInMemory, __resetPendingTripStep, getPendingTripStep } from '@/services/pendingTripStep';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const RIDER_ID = '44444444-4444-4444-8444-444444444444';

const ACCEPT = 'Aceptar viaje';
const NEXT_STEP = 'Siguiente paso';
const FINISH = 'Terminar y cobrar';
const CLOSE_SUMMARY = 'Cerrar resumen';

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
  const { acceptRide, advanceStatus, clearCompletedTrip } = useDriverRideActions();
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
        <Pressable accessibilityRole="button" accessibilityLabel={NEXT_STEP} onPress={() => { void advanceStatus(); }}>
          <Text>{NEXT_STEP}</Text>
        </Pressable>
      ) : null}
      {trip ? (
        <Pressable accessibilityRole="button" accessibilityLabel={FINISH} onPress={() => { finish.open(); finish.confirm(); }}>
          <Text>{FINISH}</Text>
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
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequests: {}, activeTrip: null, isAdvancing: false, lastActiveVersion: 0, applySeq: 0 });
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
    expect(toastTexts()).toContain(tr('trip.finish_offline', { ns: 'driver' }));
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
    await __forgetPendingTripStepInMemory();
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
    await __forgetPendingTripStepInMemory();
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
    await __forgetPendingTripStepInMemory();
    useDriverRideStore.getState().reset();
    useDriverRideStore.getState().setActiveTrip(rideRow({ status: 'arrived_at_pickup', version: 5 } as Partial<Ride>));
    await renderScreen(Harness);
    online = true;
    await advance(60_000);

    expect(stepCalls()).toHaveLength(2);
    expect(screenStatus()).toBe('in_progress');
  });
});

