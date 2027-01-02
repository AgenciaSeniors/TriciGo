import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
// ============================================================
// A late result of a trip action speaks only of what the action was started for (TG-96).
//
// Every action of a trip (a step, "Finalizar", "Terminar", a cancellation, an accept) travels while
// the phone goes on: support can put another ride on screen, and another driver can sign in on the
// same phone. The answer that comes then is about the account, the ride and the tap it was started
// for. It must not touch the screen, the kept step, the button, the far-pin question or the GPS
// binding of what is there now, and it says nothing on it.
//
// The real hooks run against the fake backend, which holds each answer until the test gives it.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Pressable, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Toast from 'react-native-toast-message';
import { executeOrQueue, presenceService, rideService } from '@tricigo/api';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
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
    executeOrQueue: vi.fn(async () => ({ executed: false })),
  };
});

import { useDriverRideActions, useDriverRideInit } from '@/hooks/useDriverRide';
import { useFinishRide } from '@/hooks/useFinishRide';
import { useDestinationArrival } from '@/hooks/useDestinationArrival';
import { demoteBgLocationToOnline, stopBgLocationTracking } from '@/services/locationBackgroundTask';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';
import {
  __forgetPendingTripStepInMemory,
  __resetPendingTripStep,
  getPendingTripStep,
  setPendingTripStep,
} from '@/services/pendingTripStep';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { useOfferPauseStore } from '@/stores/offerPause.store';

const ACCOUNT_A = { user: '11111111-1111-4111-8111-111111111111', driver: '22222222-2222-4222-8222-222222222222' };
const ACCOUNT_B = { user: '66666666-6666-4666-8666-666666666666', driver: '77777777-7777-4777-8777-777777777777' };
const RIDE_A = '33333333-3333-4333-8333-333333333333';
const RIDE_B = '55555555-5555-4555-8555-555555555555';

const NEXT_STEP = 'Siguiente paso';
const FINISH_HERE = 'El pasajero ya llegó';
const FINISH = 'Terminar y cobrar';
const CANCEL = 'Cancelar viaje';
const ACCEPT = 'Aceptar';

const dropped = () => {
  throw new TypeError('Network request failed');
};

function ride(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_A,
    customer_id: '44444444-4444-4444-8444-444444444444',
    driver_id: ACCOUNT_A.driver,
    status: 'accepted',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    pickup_location: { latitude: 23.1352, longitude: -82.3597 },
    dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
    estimated_fare_cup: 2600,
    estimated_distance_m: 2500,
    estimated_duration_s: 600,
    created_at: new Date().toISOString(),
    accepted_at: new Date().toISOString(),
    version: 5,
    ...overrides,
  } as Ride;
}

let cancelOutcome: string | null = null;
function Trip() {
  const { acceptRide, advanceStatus, cancelTrip } = useDriverRideActions();
  const finish = useFinishRide();
  const button = (label: string, onPress: () => void) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}><Text>{label}</Text></Pressable>
  );
  return (
    <View>
      {button(NEXT_STEP, () => { void advanceStatus(); })}
      {button(FINISH_HERE, () => { void advanceStatus({ confirmFar: true }); })}
      {button(FINISH, () => { finish.open(); finish.confirm(); })}
      {button(CANCEL, () => { void cancelTrip('vehicle_issue' as never).then((o) => { cancelOutcome = o; }); })}
      {button(ACCEPT, () => { void acceptRide(RIDE_A); })}
    </View>
  );
}
function TripWithPoll() {
  useDriverRideInit();
  return <Trip />;
}

let backend: FakeSupabase;

const STEP = ['update_ride_status_versioned', 'update_ride_status_v2'];
const COMPLETE = ['complete_ride_and_pay_versioned', 'complete_ride_and_pay'];
const FINISH_RPC = ['driver_finish_ride_versioned', 'driver_finish_ride'];
const CANCEL_RPC = ['driver_cancel_ride'];
const ACCEPT_RPC = ['accept_ride_v2'];

/** Holds the answers of an RPC, or of a path; `answer` gives the next one (a throw is a dropped line). */
function hold(names: string[]) {
  const held: { resolve: (r: Response) => void; reject: (e: unknown) => void }[] = [];
  for (const name of names) {
    backend.onPath(name.startsWith('/') ? name : `/rest/v1/rpc/${name}`, () => new Promise<Response>((resolve, reject) => { held.push({ resolve, reject }); }));
  }
  return {
    count: () => held.length,
    answer: async (response: () => Response) => {
      const next = held.shift();
      if (!next) throw new Error('nothing was sent');
      try { next.resolve(response()); } catch (e) { next.reject(e); }
      for (let i = 0; i < 4; i++) await flush();
    },
  };
}
function calls(names: string[], rideId?: string) {
  return backend.requests.filter((r) => names.some((n) => r.path.startsWith(`/rest/v1/rpc/${n}`))
    && (!rideId || (r.body as { p_ride_id?: string }).p_ride_id === rideId));
}

function signInStores(account: typeof ACCOUNT_A): void {
  useAuthStore.setState({ user: { id: account.user, full_name: 'QA Triciclo', role: 'driver' } as never, isInitialized: true } as never);
  useDriverStore.setState({
    profile: { id: account.driver, user_id: account.user, status: 'approved', is_online: true, rating_avg: 5 } as never,
    isOnline: true,
  } as never);
}

/** Another driver signs in on this phone, as useAuth does it: the stores are reset first. */
async function switchToB(): Promise<void> {
  await act(async () => {
    useDriverStore.getState().reset();
    useDriverRideStore.getState().reset();
  useDriverRideStore.setState({ offerNotices: {}, offerFailure: null, closeClaims: {}, queuedFinish: null });
    signInStores(ACCOUNT_B);
  });
}

/** Another ride replaces the one on screen: support released it and assigned this one. */
async function bringB(overrides: Partial<Ride> = {}): Promise<void> {
  await act(async () => {
    const store = useDriverRideStore.getState();
    store.applyServerTrip(ride({ id: RIDE_B, version: 20, ...overrides } as Partial<Ride>), store.tripTicket());
  });
}
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
/** A response with the rows of a list or of a single row, as PostgREST gives each. */
const oneRow = (row: unknown) => () => json([row]);

const shownOnB = () => {
  const { activeTrip, farPinPrompt, isAdvancing, isDriverCanceling } = useDriverRideStore.getState();
  return {
    id: activeTrip?.id, status: activeTrip?.status, version: activeTrip?.version, farPinPrompt, isAdvancing, isDriverCanceling,
    step: getPendingTripStep(useDriverStore.getState().profile!.id)?.id,
    unbound: vi.mocked(demoteBgLocationToOnline).mock.calls.length + vi.mocked(stopBgLocationTracking).mock.calls.length,
    toasts: vi.mocked(Toast.show).mock.calls.length,
  };
};

beforeEach(async () => {
  __forgetPendingRideCloses();
  vi.useRealTimers();
  cancelOutcome = null;
  backend = installFakeSupabase();
  await backend.signIn({ id: ACCOUNT_A.user, phone: '+5355550199' });
  __resetStatusTransitionBuffer();
  __resetVersionedRpcs();
  await __resetPendingTripStep();
  useDriverRideStore.getState().reset();
  const { lastActiveVersion, applySeq } = useDriverRideStore.getInitialState();
  useDriverRideStore.setState({ incomingRequests: [], dismissedRequests: {}, lastActiveVersion, applySeq });
  useLocationStore.setState({ latitude: null, longitude: null, heading: null });
  useOfferPauseStore.setState({ pausedUntil: null });
  signInStores(ACCOUNT_A);
  backend.onPath('/rest/v1/rpc/driver_heartbeat', () => json(null));
  backend.onPath('/rest/v1/rpc/check_accept_ride_eligibility', () => json(true));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json([{ distance_m: 2500, point_count: 40 }]));
  backend.onPath('/rest/v1/rides', (req) => emptyRestResponse(req));
});

// ---------------------------------------------------------------------------------------------
describe('cross-review of the redesign, round 3', () => {
  it('B1: a late write of the previous account\'s step does not delete the step of the account signed in now', async () => {
    vi.useFakeTimers();
    // Only A's write is stuck.
    const original = AsyncStorage.setItem.bind(AsyncStorage);
    const stuck: (() => void)[] = [];
    const spy = vi.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key: string, value: string) => {
      if (value.includes(ACCOUNT_A.driver)) await new Promise<void>((resolve) => { stuck.push(resolve); });
      return original(key, value);
    });
    try {
      for (const name of STEP) backend.onPath(`/rest/v1/rpc/${name}`, dropped);
      backend.onPath('/rest/v1/rides', dropped);
      useDriverRideStore.getState().setActiveTrip(ride());
      const first = await renderScreen(Trip);
      await press(getButton(NEXT_STEP));
      await advance(2_500);
      await first.unmount();

      await switchToB();
      useDriverRideStore.getState().setActiveTrip(ride({ id: RIDE_B, driver_id: ACCOUNT_B.driver, version: 9 } as Partial<Ride>));
      const second = await renderScreen(Trip);
      await press(getButton(NEXT_STEP));
      await advance(2_500);
      const mine = getPendingTripStep(ACCOUNT_B.driver)?.id;
      expect(mine).toBeDefined();

      stuck.splice(0).forEach((r) => r());
      for (let i = 0; i < 4; i++) await flush();
      expect(getPendingTripStep(ACCOUNT_B.driver)?.id).toBe(mine);

      // On the phone too: after the process dies it is found and sent.
      await second.unmount();
      vi.clearAllTimers();
      __forgetPendingTripStepInMemory();
      for (const name of STEP) {
        backend.onPath(`/rest/v1/rpc/${name}`, () => json({ success: true, ride_version: 12, ride_status: 'driver_en_route' }));
      }
      await renderScreen(Trip);
      await advance(60_000);
      expect(getPendingTripStep(ACCOUNT_B.driver)).toBeNull();
      expect(useDriverRideStore.getState().activeTrip?.status).toBe('driver_en_route');
    } finally {
      spy.mockRestore();
    }
  });

  it('R1: the late answer of "El pasajero ya llegó" does not close the same question of the next ride', async () => {
    const step = hold(STEP);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'in_progress' }));
    await renderScreen(Trip);
    await press(getButton(FINISH_HERE));
    expect(step.count()).toBe(1);

    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>), store.tripTicket());
      store.setFarPinPrompt({ distanceM: 800 });
    });
    await step.answer(() => json({ success: true, far_from_pin_override: true, ride_version: 8, ride_status: 'arrived_at_destination' }));

    expect(useDriverRideStore.getState().farPinPrompt).toEqual({ distanceM: 800 });
  });

  it('R2: a late "Finalizar" does not unbind the GPS of the next ride', async () => {
    const complete = hold(COMPLETE);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await flush();
    expect(complete.count()).toBe(1);

    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(ride({ id: RIDE_B, status: 'accepted', version: 20 } as Partial<Ride>), store.tripTicket());
    });
    await complete.answer(() => json({ final_fare_cup: 2600, payment_method: 'cash', ride_version: 8 }));

    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
    expect(stopBgLocationTracking).not.toHaveBeenCalled();
  });

  it('R3: a ride given back between the two reads of the poll stays on screen', async () => {
    vi.useFakeTimers();
    let givenBack = false;
    const held = ride({ status: 'driver_en_route' });
    const back = ride({ status: 'accepted', version: 7 } as Partial<Ride>);
    backend.onPath('/rest/v1/rides', (req) => {
      if (!req.path.includes('driver_id=eq.')) return restRowsResponse(req, [back]);
      // The active lookup runs while the ride is released: empty. The server gives it back right after.
      return givenBack ? emptyRestResponse(req) : restRowsResponse(req, [held]);
    });
    useDriverRideStore.getState().setActiveTrip(held);
    await renderScreen(TripWithPoll);
    await flush();
    givenBack = true;
    await advance(5_000);
    for (let i = 0; i < 4; i++) await flush();

    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_A, status: 'accepted', version: 7 });
    expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
    const said = vi.mocked(Toast.show).mock.calls.map(([o]) => (o as { text1?: string }).text1);
    expect(said).toEqual([tr('trip.trip_updated_title', { ns: 'driver' })]);
  });
});

// ---------------------------------------------------------------------------------------------
describe('no late result touches what replaced its trip', () => {
  interface Case {
    name: string;
    from: Ride['status'];
    tap: string;
    rpc: string[];
    answer: () => Response;
  }
  const refused = () => json({ code: 'P0001', message: 'Rechazado', details: null, hint: null }, { status: 400 });
  const CASES: Case[] = [
    { name: 'a step that landed', from: 'accepted', tap: NEXT_STEP, rpc: STEP, answer: () => json({ success: true, ride_version: 8, ride_status: 'driver_en_route' }) },
    { name: 'a step waiting for the passenger', from: 'driver_en_route', tap: NEXT_STEP, rpc: STEP, answer: () => json({ gated: true, reason: 'pending_rider_confirmation', distance_m: 300 }) },
    { name: 'a step refused', from: 'accepted', tap: NEXT_STEP, rpc: STEP, answer: refused },
    { name: 'a step with no line', from: 'accepted', tap: NEXT_STEP, rpc: STEP, answer: dropped },
    { name: 'a step too far from the pin', from: 'in_progress', tap: NEXT_STEP, rpc: STEP, answer: () => json({ code: 'P0001', message: 'Estás a 900 m', details: 'too_far_for_bypass', hint: null }, { status: 400 }) },
    { name: '"El pasajero ya llegó"', from: 'in_progress', tap: FINISH_HERE, rpc: STEP, answer: () => json({ success: true, far_from_pin_override: true, ride_version: 8, ride_status: 'arrived_at_destination' }) },
    { name: '"Finalizar" charged', from: 'arrived_at_destination', tap: NEXT_STEP, rpc: COMPLETE, answer: () => json({ final_fare_cup: 2600, payment_method: 'cash', ride_version: 8 }) },
    { name: '"Finalizar" refused', from: 'arrived_at_destination', tap: NEXT_STEP, rpc: COMPLETE, answer: refused },
    { name: '"Finalizar" with no line', from: 'arrived_at_destination', tap: NEXT_STEP, rpc: COMPLETE, answer: dropped },
    { name: '"Terminar" charged', from: 'in_progress', tap: FINISH, rpc: FINISH_RPC, answer: () => json({ status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2600, payment_method: 'cash', ride_version: 8 }) },
    { name: '"Terminar" with no line', from: 'in_progress', tap: FINISH, rpc: FINISH_RPC, answer: dropped },
    { name: 'a cancellation done', from: 'accepted', tap: CANCEL, rpc: CANCEL_RPC, answer: () => json({ success: true }) },
    { name: 'a cancellation already closed', from: 'accepted', tap: CANCEL, rpc: CANCEL_RPC, answer: () => json({ error: 'ride_already_closed', status: 'canceled' }) },
    { name: 'a cancellation with no line', from: 'accepted', tap: CANCEL, rpc: CANCEL_RPC, answer: dropped },
  ];

  /** What the next ride has going on when the late result comes: its question, its kept step, its button, its cancellation. */
  async function busyB(driverId: string): Promise<void> {
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(ride({ id: RIDE_B, driver_id: driverId, status: 'in_progress', version: 20 } as Partial<Ride>), store.tripTicket());
      store.setFarPinPrompt({ distanceM: 800 });
      store.beginAdvance();
      store.setDriverCanceling(true);
      setPendingTripStep({ driverId, rideId: RIDE_B, fromStatus: 'in_progress' });
    });
    await flush();
  }

  for (const c of CASES) {
    for (const other of ['another ride on screen', 'another account on the phone'] as const) {
      it(`${c.name}, with ${other}`, async () => {
        vi.useFakeTimers();
        const request = hold(c.rpc);
        useDriverRideStore.getState().setActiveTrip(ride({ status: c.from }));
        await renderScreen(Trip);
        await press(getButton(c.tap));
        for (let i = 0; i < 4; i++) await flush();
        expect(request.count()).toBe(1);

        if (other === 'another account on the phone') await switchToB();
        await busyB(other === 'another account on the phone' ? ACCOUNT_B.driver : ACCOUNT_A.driver);
        const before = shownOnB();

        await request.answer(c.answer);
        // A retry or a read-back of the old action would show up here.
        await advance(8_000);

        expect(shownOnB()).toEqual(before);
        expect(calls(c.rpc, RIDE_A)).toHaveLength(1);
      });
    }
  }

  it('an accept refused after another account signed in says nothing to it', async () => {
    const accept = hold(ACCEPT_RPC);
    await renderScreen(Trip);
    await press(getButton(ACCEPT));
    for (let i = 0; i < 4; i++) await flush();
    expect(accept.count()).toBe(1);
    await switchToB();
    const before = vi.mocked(Toast.show).mock.calls.length;
    await accept.answer(() => json({ error: 'insufficient_balance' }));
    expect(vi.mocked(Toast.show).mock.calls.length).toBe(before);
  });

  it('a late cancellation tells its sheet that it is over, and leaves the next ride alone', async () => {
    const cancel = hold(CANCEL_RPC);
    useDriverRideStore.getState().setActiveTrip(ride());
    await renderScreen(Trip);
    await press(getButton(CANCEL));
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.applyServerTrip(ride({ id: RIDE_B, version: 20 } as Partial<Ride>), store.tripTicket());
    });
    // The cancellation of the ride that left does not hold the next one.
    expect(useDriverRideStore.getState().isDriverCanceling).toBe(false);
    await cancel.answer(refused);
    expect(cancelOutcome).toBe('already_closed');
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
  });

  it('the question and the button of a ride the sync took off do not stay for the next one', async () => {
    hold(STEP);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'in_progress' }));
    await renderScreen(Trip);
    useDriverRideStore.getState().setFarPinPrompt({ distanceM: 900 });
    await press(getButton(NEXT_STEP));
    await flush();
    expect(useDriverRideStore.getState().isAdvancing).toBe(true);
    await act(async () => {
      const store = useDriverRideStore.getState();
      store.setActiveTrip(null);
      const after = useDriverRideStore.getState();
      after.applyServerTrip(ride({ id: RIDE_B, version: 20 } as Partial<Ride>), after.tripTicket());
    });
    expect(useDriverRideStore.getState()).toMatchObject({ farPinPrompt: null, isAdvancing: false });
  });

  it('the accept tells the passenger the vehicle of the account that accepts, not of the previous one', async () => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [
      req.path.includes(ACCOUNT_B.driver)
        ? { id: 'v-b', driver_id: ACCOUNT_B.driver, type: 'moto', plate_number: 'QA-B', make: 'B', model: 'B', color: 'rojo', is_active: true }
        : { id: 'v-a', driver_id: ACCOUNT_A.driver, type: 'triciclo', plate_number: 'QA-A', make: 'A', model: 'A', color: 'azul', is_active: true },
    ]));
    const first = await renderScreen(TripWithPoll);
    for (let i = 0; i < 4; i++) await flush();
    await first.unmount();
    await switchToB();
    useLocationStore.setState({ latitude: 23.13, longitude: -82.36 });
    await renderScreen(TripWithPoll);
    for (let i = 0; i < 4; i++) await flush();

    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => json({ success: true }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride({ driver_id: ACCOUNT_B.driver, version: 30 } as Partial<Ride>)]));
    await press(getButton(ACCEPT));
    for (let i = 0; i < 6; i++) await flush();

    expect(presenceService.broadcastDriverAccepted).toHaveBeenCalledWith(RIDE_A, expect.objectContaining({
      driverId: ACCOUNT_B.driver, vehiclePlate: 'QA-B',
    }));
  });

  // 00713 puts the vehicle on the ride. The one at hand can be older: a choice that landed after the
  // app gave up on it, or one made on another phone (cross-review of TG-6).
  it.each([
    ['the one the app has', 'v-a', 'QA-A'],
    ['another one: it goes without the vehicle, never with the wrong one', 'v-other', null],
  ])('the accept announces only the vehicle the server put on the ride (%s)', async (_case, rideVehicle, plate) => {
    vi.useFakeTimers();
    backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [
      { id: 'v-a', driver_id: ACCOUNT_A.driver, type: 'triciclo', plate_number: 'QA-A', make: 'A', model: 'A', color: 'azul', is_active: true },
    ]));
    useLocationStore.setState({ latitude: 23.13, longitude: -82.36 });
    await renderScreen(TripWithPoll);
    for (let i = 0; i < 4; i++) await flush();

    vi.mocked(presenceService.broadcastDriverAccepted).mockClear();
    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => json({ success: true }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      ride({ driver_id: ACCOUNT_A.driver, version: 30, vehicle_id: rideVehicle } as Partial<Ride>),
    ]));
    await press(getButton(ACCEPT));
    for (let i = 0; i < 6; i++) await flush();

    expect(presenceService.broadcastDriverAccepted).toHaveBeenCalledWith(RIDE_A, expect.objectContaining({
      driverId: ACCOUNT_A.driver, vehiclePlate: plate, vehicleMake: plate && 'A',
    }));
  });
});

// ---------------------------------------------------------------------------------------------
describe('the trip changes between two waits of the same action', () => {
  const B_UNTOUCHED = { id: RIDE_B, status: 'accepted', version: 20 };

  it('"Finalizar": while the distance is read, nothing is charged for the ride that left', async () => {
    const distance = hold(['calculate_ride_distance']);
    hold(COMPLETE);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    await bringB();
    await distance.answer(() => json([{ distance_m: 2500, point_count: 40 }]));
    await settle();
    expect(calls(COMPLETE)).toHaveLength(0);
  });

  it('"Finalizar": during the pause between two attempts, the second one is not made', async () => {
    vi.useFakeTimers();
    for (const name of COMPLETE) backend.onPath(`/rest/v1/rpc/${name}`, dropped);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    const sent = calls(COMPLETE).length;
    await bringB();
    await advance(10_000);
    expect(calls(COMPLETE)).toHaveLength(sent);
    expect(executeOrQueue).not.toHaveBeenCalled();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);
  });

  it('"Finalizar": a failed reply after the ride left is kept as a check and never queued', async () => {
    vi.useFakeTimers();
    const complete = hold(COMPLETE);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    expect(complete.count()).toBe(1);
    await bringB();
    await complete.answer(dropped);
    await advance(60_000);
    expect(calls(COMPLETE)).toHaveLength(1);
    expect(executeOrQueue).not.toHaveBeenCalled();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);
  });

  it('"Finalizar": a pending read while another ride arrives keeps that ride and its GPS', async () => {
    vi.useFakeTimers();
    for (const name of COMPLETE) backend.onPath(`/rest/v1/rpc/${name}`, dropped);
    const read = hold(['/rest/v1/rides']);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    expect(calls(COMPLETE)).toHaveLength(1);
    await bringB();
    const toasts = vi.mocked(Toast.show).mock.calls.length;
    await read.answer(() => json(ride({ status: 'completed', version: 8, final_fare_cup: 2600 })));
    expect(executeOrQueue).not.toHaveBeenCalled();
    expect(demoteBgLocationToOnline).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show).mock.calls.length).toBe(toasts);
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);
  });

  it('"Finalizar": the minutes of waiting read later do not land on the summary of another ride', async () => {
    for (const name of COMPLETE) {
      backend.onPath(`/rest/v1/rpc/${name}`, () => json({ final_fare_cup: 2600, payment_method: 'cash', ride_version: 8, wait_time_charge_cup: 300 }));
    }
    const row = hold(['/rest/v1/rides']);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_destination' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    expect(row.count()).toBe(1);
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(null);
      useDriverRideStore.getState().setActiveTrip(ride({ id: RIDE_B, status: 'completed', version: 30, wait_time_minutes: 1 } as Partial<Ride>));
    });
    await row.answer(oneRow(ride({ status: 'completed', wait_time_minutes: 9, wait_time_charge_cup: 300 } as Partial<Ride>)));
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_B, wait_time_minutes: 1 });
  });

  it('"Terminar": the summary read after the charge does not land on another ride\'s', async () => {
    for (const name of FINISH_RPC) {
      backend.onPath(`/rest/v1/rpc/${name}`, () => json({ status: 'completed', finished_via: 'driver_trail', final_fare_cup: 2600, payment_method: 'cash', ride_version: 8 }));
    }
    const row = hold(['/rest/v1/rides']);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'in_progress' }));
    await renderScreen(Trip);
    await press(getButton(FINISH));
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');
    expect(row.count()).toBe(1);
    await act(async () => {
      useDriverRideStore.getState().setActiveTrip(null);
      useDriverRideStore.getState().setActiveTrip(ride({ id: RIDE_B, status: 'completed', version: 30, final_fare_cup: 900 } as Partial<Ride>));
    });
    await row.answer(oneRow(ride({ status: 'completed', completed_at: new Date().toISOString(), final_fare_cup: 2600 } as Partial<Ride>)));
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_B, final_fare_cup: 900 });
  });

  it('a step read back after its ride left does not announce itself on the next ride', async () => {
    for (const name of STEP) backend.onPath(`/rest/v1/rpc/${name}`, dropped);
    const readBack = hold(['/rest/v1/rides']);
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'arrived_at_pickup' }));
    await renderScreen(Trip);
    await press(getButton(NEXT_STEP));
    await settle();
    expect(readBack.count()).toBe(1);
    // The next ride is at the status the step was going to.
    await bringB({ status: 'in_progress' });
    await readBack.answer(oneRow(ride({ status: 'in_progress', version: 8 } as Partial<Ride>)));
    await settle();
    expect(Toast.show).not.toHaveBeenCalled();
  });

  it('an accept read back after another account signed in says nothing to it', async () => {
    for (const name of ACCEPT_RPC) backend.onPath(`/rest/v1/rpc/${name}`, dropped);
    const readBack = hold(['/rest/v1/rides']);
    await renderScreen(Trip);
    await press(getButton(ACCEPT));
    await settle();
    expect(readBack.count()).toBe(1);
    await switchToB();
    await readBack.answer(() => json([]));
    await settle();
    expect(Toast.show).not.toHaveBeenCalled();
  });

  it('a realtime change of a ride that left does not bring it back over the next one', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride()]));
    await renderScreen(TripWithPoll);
    await settle();
    const [, onChange] = vi.mocked(rideService.subscribeToRide).mock.calls[0]! as unknown as [string, (r: Ride) => void];
    await bringB();
    await act(async () => { onChange(ride({ status: 'driver_en_route', version: 50 } as Partial<Ride>)); });
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);
  });

  it('a realtime change of the ride accepted here does not bring it back either', async () => {
    backend.onPath('/rest/v1/rpc/accept_ride_v2', () => json({ success: true }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [ride()]));
    await renderScreen(Trip);
    await press(getButton(ACCEPT));
    await settle();
    const [, onChange] = vi.mocked(rideService.subscribeToRide).mock.calls[0]! as unknown as [string, (r: Ride) => void];
    await bringB();
    await act(async () => { onChange(ride({ status: 'driver_en_route', version: 50 } as Partial<Ride>)); });
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);
  });

  it('announces a successful cancellation without an offer pause', async () => {
    const cancel = hold(CANCEL_RPC);
    useDriverRideStore.getState().setActiveTrip(ride());
    await renderScreen(Trip);
    await press(getButton(CANCEL));
    expect(Toast.show).not.toHaveBeenCalled();
    await cancel.answer(() => json({ success: true, driver_cancellation: {
      kind: 'exempt_reason', counted: false, pause_minutes: 0, pause_until: null,
    } }));
    expect(cancelOutcome).toBe('cancelled');
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({ text1: 'Cancelaste el viaje' }));
    expect(useOfferPauseStore.getState().pausedUntil).toBeNull();
  });

  it('keeps the offer pause in the cancellation notice', async () => {
    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    const cancel = hold(CANCEL_RPC);
    useDriverRideStore.getState().setActiveTrip(ride());
    await renderScreen(Trip);
    await press(getButton(CANCEL));
    await cancel.answer(() => json({ success: true, driver_cancellation: {
      kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: until,
    } }));
    expect(cancelOutcome).toBe('cancelled');
    expect(useOfferPauseStore.getState().pausedUntil).toBe(until);
    expect(Toast.show).toHaveBeenLastCalledWith(expect.objectContaining({
      text1: 'Cancelaste el viaje', text2: expect.stringContaining('No recibirás ofertas hasta las'), visibilityTime: 6000,
    }));
  });

  it('the pause of a late cancellation is the driver\'s: it is kept with another ride on screen, never for another account', async () => {
    const until = new Date(Date.now() + 15 * 60_000).toISOString();
    const done = () => json({ success: true, driver_cancellation: { kind: 'counted', counted: true, strike: 1, pause_minutes: 15, pause_until: until } });
    const cancel = hold(CANCEL_RPC);
    useDriverRideStore.getState().setActiveTrip(ride());
    const first = await renderScreen(Trip);
    await press(getButton(CANCEL));
    await bringB();
    await cancel.answer(done);
    expect(useOfferPauseStore.getState().pausedUntil).toBe(until);
    expect(useDriverRideStore.getState().activeTrip).toMatchObject(B_UNTOUCHED);

    useOfferPauseStore.setState({ pausedUntil: null });
    await press(getButton(CANCEL));
    await switchToB();
    await cancel.answer(done);
    expect(useOfferPauseStore.getState().pausedUntil).toBeNull();
    await first.unmount();
  });

  it('the sync that takes a ride off the screen unbinds its GPS', async () => {
    useDriverRideStore.getState().setActiveTrip(ride());
    await renderScreen(TripWithPoll);
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(demoteBgLocationToOnline).toHaveBeenCalledWith(ACCOUNT_A.driver);
  });

  it('a ride another driver has by the second read of the poll leaves the screen', async () => {
    vi.useFakeTimers();
    let gone = false;
    backend.onPath('/rest/v1/rides', (req) => {
      if (!req.path.includes('driver_id=eq.')) return restRowsResponse(req, [ride({ driver_id: ACCOUNT_B.driver, version: 9 } as Partial<Ride>)]);
      return gone ? emptyRestResponse(req) : restRowsResponse(req, [ride()]);
    });
    useDriverRideStore.getState().setActiveTrip(ride());
    await renderScreen(TripWithPoll);
    await settle();
    gone = true;
    await advance(5_000);
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
  });
});

// TG-403: unlike confirmFar above, the audited arrival has its own RPC and read-back.
describe('manual destination arrival', () => {
  const manual = ['driver_manual_destination_arrival'];
  const requestId = '88888888-8888-4888-8888-888888888888';
  const arrived = () => json({ success: true, ride_status: 'arrived_at_destination', ride_version: 24 });

  function ManualArrival() {
    const { state, confirmManual } = useDestinationArrival();
    if (state.kind !== 'waiting' || !state.manualAvailable) return null;
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={FINISH_HERE} onPress={() => { void confirmManual(); }}>
        <Text>{FINISH_HERE}</Text>
      </Pressable>
    );
  }

  async function submit() {
    const write = hold(manual);
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json({
      request_id: requestId, target: 'destination', answer: 'pending', rejection_id: null,
      manual_enabled: true, eligible: true, reason: 'eligible', remaining_s: 0,
      ride_status: 'in_progress', ride_version: 5,
    }));
    useLocationStore.setState({ latitude: 23.1436, longitude: -82.379 });
    useDriverRideStore.getState().setActiveTrip(ride({ status: 'in_progress' }));
    useDriverRideStore.getState().setArrivalWait({
      rideId: RIDE_A, requestId, target: 'destination', answer: 'pending', rejectionId: null, rideVersion: 6,
    });
    await renderScreen(ManualArrival);
    await settle();
    await press(getButton(FINISH_HERE));
    await settle();
    expect(write.count()).toBe(1);
    expect(calls(manual).map((r) => r.body)).toMatchObject([{ p_ride_id: RIDE_A, p_request_id: requestId }]);
    return write;
  }

  it('applies a current success once and clears only its wait without charging', async () => {
    const write = await submit();
    await press(getButton(FINISH_HERE));
    await write.answer(arrived);
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_A, status: 'arrived_at_destination', version: 24 });
    expect(useDriverRideStore.getState().arrivalWait).toBeNull();
    expect(calls(manual)).toHaveLength(1);
    expect(calls([...COMPLETE, ...FINISH_RPC])).toHaveLength(0);
  });

  it('reconciles a lost reply for the current ride without resubmitting', async () => {
    const write = await submit();
    const read = hold(['/rest/v1/rides']);
    await write.answer(dropped);
    expect(read.count()).toBe(1);
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rides')).at(-1)?.path).toContain('id=eq.' + RIDE_A);
    await read.answer(oneRow(ride({ status: 'arrived_at_destination', version: 24 })));
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_A, status: 'arrived_at_destination', version: 24 });
    expect(calls(manual)).toHaveLength(1);
    expect(calls([...COMPLETE, ...FINISH_RPC])).toHaveLength(0);
  });

  for (const owner of ['another ride', 'another driver'] as const) {
    it.each(['success', 'failure', 'read-back'] as const)('ignores a late %s with ' + owner, async (result) => {
      const write = await submit();
      const read = hold(['/rest/v1/rides']);
      if (result === 'read-back') {
        await write.answer(dropped);
        expect(read.count()).toBe(1);
      }
      if (owner === 'another driver') await switchToB();
      const next = { rideId: RIDE_B, requestId: '99999999-9999-4999-8999-999999999999',
        target: 'destination', answer: 'pending', rejectionId: null, rideVersion: 21 } as const;
      await bringB({ status: 'in_progress', driver_id: useDriverStore.getState().profile!.id });
      await act(async () => { useDriverRideStore.getState().setArrivalWait(next); });
      await settle();
      const before = shownOnB();
      expect(before).toMatchObject({ id: RIDE_B, status: 'in_progress', version: 20 });

      if (result === 'read-back') {
        await read.answer(oneRow(ride({ status: 'arrived_at_destination', version: 24 })));
      } else {
        await write.answer(result === 'success' ? arrived : dropped);
      }
      expect(shownOnB()).toEqual(before);
      expect(useDriverRideStore.getState().arrivalWait).toEqual(next);
      expect(read.count()).toBe(0);
      expect(calls(manual)).toHaveLength(1);
      expect(calls([...COMPLETE, ...FINISH_RPC])).toHaveLength(0);
    });
  }
});
