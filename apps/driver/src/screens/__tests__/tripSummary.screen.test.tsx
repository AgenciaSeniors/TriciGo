import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
// ============================================================
// The driver always sees how his trip ended, with the amount to collect (TG-76).
//
// Seen on the iOS simulator on 2026-12-09, 3 of 3 times: the driver taps "Sí, terminar y cobrar", the
// server charges, the answer is lost, and the app never shows "Viaje completado" nor the amount. The
// charge writes the driver's profile; that change reaches the app, the trip sync runs again, finds no
// active trip and took the ride off the screen without reading how it had ended.
//
// Whatever tells the app that its trip is over (a late answer, the 5 s poll, the sync, opening the app
// again) has to end the same way: the summary with what the server charged, once; or the notice of why
// the trip left. These tests run the real hooks and the real summary against the fake backend.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { Pressable, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { router } from 'expo-router';
import type { Ride } from '@tricigo/types';
import { advance, flush, getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('@react-native-community/netinfo', () => ({
  default: { configure: vi.fn(), refresh: vi.fn(async () => ({ isConnected: true })), addEventListener: vi.fn(() => vi.fn()), fetch: vi.fn(async () => ({ isConnected: true })) },
}));
vi.mock('@/services/locationBackgroundTask', () => ({
  demoteBgLocationToOnline: vi.fn(async () => undefined),
  stopBgLocationTracking: vi.fn(async () => undefined),
}));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/components/RiderRatingSheet', () => ({ RiderRatingSheet: () => null }));
vi.mock('@/components/ExcessDistanceSheet', () => ({ ExcessDistanceSheet: () => null }));
vi.mock('@tricigo/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tricigo/api')>();
  return {
    ...actual,
    rideService: { ...actual.rideService, subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })) },
  };
});

import { TripCompleteView } from '@/components/trip/TripCompleteView';
import { __forgetTripNotices, requestTripSync, useDriverRideActions, useDriverRideInit } from '@/hooks/useDriverRide';
import { useFinishRide } from '@/hooks/useFinishRide';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';
import { __resetPendingTripStep } from '@/services/pendingTripStep';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const DRIVER_ID = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const RIDER_ID = '44444444-4444-4444-8444-444444444444';
const D = { ns: 'driver' };

const FINISH = 'Sí, terminar y cobrar';
const CANCEL = 'Cancelar viaje';
const CLOSE = 'Cerrar resumen';
/** trip.passenger_canceled_title: its text lives in the code. */
const PASSENGER_CANCELED = 'Viaje cancelado';

/** What the server charged: not the estimate the app had. */
const CHARGED = { status: 'completed', final_fare_cup: 2974, payment_method: 'cash', actual_distance_m: 3100, actual_duration_s: 720, completed_at: '2026-12-10T08:00:00Z' };

function ride(overrides: Partial<Ride> = {}): Ride {
  return {
    id: RIDE_ID,
    customer_id: RIDER_ID,
    driver_id: DRIVER_ID,
    status: 'in_progress',
    service_type: 'triciclo_basico',
    payment_method: 'cash',
    ride_mode: 'passenger',
    estimated_fare_cup: 2600,
    estimated_distance_m: 2500,
    estimated_duration_s: 600,
    pickup_at: new Date(Date.now() - 10 * 60_000).toISOString(),
    created_at: new Date().toISOString(),
    tip_amount: 0,
    version: 5,
    ...overrides,
  } as Ride;
}

/** How many times the summary came on screen. */
let summaries = 0;
let lastSeen: string | null = null;
function Summary() {
  const { clearCompletedTrip } = useDriverRideActions();
  const id = useDriverRideStore((s) => s.activeTrip?.id ?? null);
  if (lastSeen !== id) { lastSeen = id; summaries += 1; }
  return (
    <View>
      <TripCompleteView />
      <Pressable accessibilityRole="button" accessibilityLabel={CLOSE} onPress={clearCompletedTrip}><Text>{CLOSE}</Text></Pressable>
    </View>
  );
}

function ActiveTrip() {
  const finish = useFinishRide();
  const { cancelTrip } = useDriverRideActions();
  return (
    <View>
      <Pressable accessibilityRole="button" accessibilityLabel={FINISH} onPress={() => { finish.open(); finish.confirm(); }}><Text>{FINISH}</Text></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel={CANCEL} onPress={() => { void cancelTrip('vehicle_issue' as never); }}><Text>{CANCEL}</Text></Pressable>
    </View>
  );
}
function App() {
  useDriverRideInit();
  const status = useDriverRideStore((s) => s.activeTrip?.status);
  if (!status) lastSeen = null;
  if (status === 'completed') return <Summary />;
  return status ? <ActiveTrip /> : <Text>Sin viaje</Text>;
}

let backend: FakeSupabase;
/** The ride on the server. Null: the driver cannot read it. */
let server: Ride | null;
let offline: boolean;

const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };
const summaryOnScreen = () => screenText().includes(tr('trip.trip_completed', D));
const notices = () => vi.mocked(Toast.show).mock.calls.map(([o]) => String((o as { text1?: string }).text1 ?? ''));
const FINISH_PATHS = ['/rest/v1/rpc/driver_finish_ride', '/rest/v1/rpc/driver_finish_ride_versioned'];

function signIn(id = DRIVER_ID, userId = USER_ID): void {
  useAuthStore.setState({ user: { id: userId, full_name: 'QA Triciclo', role: 'driver' } as never, isInitialized: true } as never);
  useDriverStore.setState({
    profile: { id, user_id: userId, status: 'approved', is_online: true, rating_avg: 5 } as never, isOnline: true,
  } as never);
}
/** The charge wrote driver_profiles (the trip counter): realtime hands the app a new profile object. */
async function profileChanged(): Promise<void> {
  await act(async () => {
    const { profile } = useDriverStore.getState();
    useDriverStore.getState().setProfile({ ...profile!, total_rides_completed: 8 } as never);
  });
  await settle();
}
/** The app is killed and opened again: nothing in memory, AsyncStorage as it was. */
async function reopen(screen: { unmount: () => Promise<void> }, who: () => void = () => signIn()) {
  await screen.unmount();
  useDriverStore.getState().reset();
  useDriverRideStore.getState().reset();
  useDriverRideStore.setState(useDriverRideStore.getInitialState(), true);
  __forgetTripNotices();
  lastSeen = null;
  who();
  const next = await renderScreen(App);
  await settle();
  return next;
}
/** The driver leaves the app, or comes back to it. The timers go on: the location service keeps the app alive. */
async function appInFront(inFront: boolean): Promise<void> {
  await act(async () => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (inFront ? 'visible' : 'hidden') });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
}
async function openTrip(overrides: Partial<Ride> = {}) {
  server = ride(overrides);
  const screen = await renderScreen(App);
  await settle();
  expect(getButton(FINISH)).toBeTruthy();
  return screen;
}
/** The driver finishes; the server does it and the answer is lost, with the line down for the read-back too. */
async function finishWithLostAnswer(charged: Partial<Ride> = CHARGED as Partial<Ride>): Promise<void> {
  for (const path of FINISH_PATHS) {
    backend.onPath(path, () => {
      server = ride({ ...charged, version: 6 } as Partial<Ride>);
      offline = true;
      throw new TypeError('Network request failed');
    });
  }
  await press(getButton(FINISH));
  await settle();
  expect(summaryOnScreen()).toBe(false);
}

beforeEach(async () => {
  __forgetPendingRideCloses();
  vi.useFakeTimers();
  summaries = 0;
  lastSeen = null;
  offline = false;
  server = null;
  backend = installFakeSupabase();
  await backend.signIn({ id: USER_ID, phone: '+5355550199' });
  __resetStatusTransitionBuffer();
  __forgetTripNotices();
  __resetVersionedRpcs();
  await __resetPendingTripStep();
  useDriverRideStore.setState(useDriverRideStore.getInitialState(), true);
  signIn();
  vi.mocked(router.push).mockClear();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/driver_heartbeat', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => {
    if (offline) throw new TypeError('Network request failed');
    const activeOnly = req.path.includes('driver_id=eq.');
    const active = !!server && !['completed', 'canceled', 'disputed', 'searching'].includes(server.status);
    if (!server || (activeOnly && (!active || !req.path.includes(server.driver_id ?? '-')))) return emptyRestResponse(req);
    return restRowsResponse(req, [server]);
  });
});

describe('"Sí, terminar y cobrar" with its answer lost', () => {
  it('the charge changes the profile and the sync runs first: the summary shows, with what the server charged', async () => {
    await openTrip();
    await finishWithLostAnswer();
    offline = false;
    await profileChanged();

    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/2[.,\s]?974/);
    await advance(60_000);
    expect(summaries).toBe(1);
  });

  it('a mixed payment says the cash to collect that the server left', async () => {
    await openTrip({ payment_method: 'tricicoin' } as Partial<Ride>);
    await finishWithLostAnswer({ ...CHARGED, payment_method: 'mixed', cash_amount_cup: 1174, wallet_amount_cup: 1800 } as Partial<Ride>);
    offline = false;
    await profileChanged();

    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/1[.,\s]?174/);
  });

  it('while the line is still down the trip stays on screen, and the summary comes with the line', async () => {
    await openTrip();
    await finishWithLostAnswer();
    // The list of active trips answers, the ride itself does not.
    let rowReads = 0;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('driver_id=eq.')) return emptyRestResponse(req);
      rowReads += 1;
      if (offline) throw new TypeError('Network request failed');
      return restRowsResponse(req, [server!]);
    });
    await profileChanged();
    expect(rowReads).toBeGreaterThan(0);
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_ID);
    offline = false;
    await advance(35_000);
    expect(summaryOnScreen()).toBe(true);
    expect(summaries).toBe(1);
  });

  it('the poll arrives before the late answer: one summary, and none after it is closed', async () => {
    await openTrip();
    let answer: (r: Response) => void = () => {};
    for (const path of FINISH_PATHS) {
      backend.onPath(path, () => new Promise<Response>((resolve) => {
        server = ride({ ...CHARGED, version: 6 } as Partial<Ride>);
        answer = resolve;
      }));
    }
    await press(getButton(FINISH));
    await advance(5_000);
    await settle();
    expect(summaryOnScreen()).toBe(true);
    const late = () => json({ ...CHARGED, finished_via: 'driver_trail', ride_version: 6 });
    answer(late());
    await settle();
    expect(summaries).toBe(1);
    expect(screenText()).toMatch(/2[.,\s]?974/);

    await press(getButton(CLOSE));
    await profileChanged();
    await advance(60_000);
    expect(summaryOnScreen()).toBe(false);
    expect(summaries).toBe(1);
  });

  it('the answer comes after the poll showed the summary and the driver closed it: it does not come back', async () => {
    await openTrip();
    let answer: (r: Response) => void = () => {};
    for (const path of FINISH_PATHS) {
      backend.onPath(path, () => new Promise<Response>((resolve) => {
        server = ride({ ...CHARGED, version: 6 } as Partial<Ride>);
        answer = resolve;
      }));
    }
    await press(getButton(FINISH));
    await advance(5_000);
    await settle();
    await press(getButton(CLOSE));
    answer(json({ ...CHARGED, finished_via: 'driver_trail', ride_version: 6 }));
    await settle();
    await advance(60_000);
    expect(summaryOnScreen()).toBe(false);
    expect(summaries).toBe(1);
  });
});

describe('the app was closed before it knew how the trip ended', () => {
  it('opening it again shows the summary, once', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    offline = false;
    const second = await reopen(first);
    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/2[.,\s]?974/);
    expect(summaries).toBe(1);

    await press(getButton(CLOSE));
    await settle();
    await reopen(second);
    await advance(60_000);
    expect(summaryOnScreen()).toBe(false);
    expect(summaries).toBe(1);
  });

  it('opened with no line, the summary comes when the line is back', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    await reopen(first);
    expect(summaryOnScreen()).toBe(false);
    await advance(35_000);
    expect(summaryOnScreen()).toBe(false);
    offline = false;
    await advance(35_000);
    expect(summaryOnScreen()).toBe(true);
    expect(summaries).toBe(1);
  });

  it('opened with the ride itself not answering, it is asked again and the summary comes', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    let rowDown = true;
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('driver_id=eq.')) return emptyRestResponse(req);
      if (rowDown) throw new TypeError('Network request failed');
      return restRowsResponse(req, [server!]);
    });
    await reopen(first);
    expect(summaryOnScreen()).toBe(false);
    rowDown = false;
    await advance(35_000);
    expect(summaryOnScreen()).toBe(true);
    expect(summaries).toBe(1);
  });

  it('a summary the driver closed is not shown again', async () => {
    const first = await openTrip();
    for (const path of FINISH_PATHS) {
      backend.onPath(path, () => {
        server = ride({ ...CHARGED, version: 6 } as Partial<Ride>);
        return json({ ...CHARGED, finished_via: 'driver_trail', ride_version: 6 });
      });
    }
    await press(getButton(FINISH));
    await settle();
    expect(summaryOnScreen()).toBe(true);
    await press(getButton(CLOSE));
    await settle();
    await reopen(first);
    await advance(60_000);
    expect(summaries).toBe(1);
  });

  it('it is not shown to another driver who signs in on the phone, and waits for its own', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    offline = false;
    const other = await reopen(first, () => signIn('77777777-7777-4777-8777-777777777777', '66666666-6666-4666-8666-666666666666'));
    await advance(35_000);
    expect(summaryOnScreen()).toBe(false);
    await reopen(other);
    expect(summaryOnScreen()).toBe(true);
  });

  it('a charged trip the passenger disputed meanwhile still shows what to collect', async () => {
    const first = await openTrip();
    await finishWithLostAnswer({ ...CHARGED, status: 'disputed' } as Partial<Ride>);
    offline = false;
    await reopen(first);
    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/2[.,\s]?974/);
  });

  it('opened while the server fails, the summary comes when it answers', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    offline = false;
    let failing = true;
    backend.onPath('/rest/v1/rides', (req) => {
      if (failing) return json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
      return req.path.includes('driver_id=eq.') ? emptyRestResponse(req) : restRowsResponse(req, [server!]);
    });
    await reopen(first);
    failing = false;
    await advance(35_000);
    expect(summaryOnScreen()).toBe(true);
  });

  it('a trip still going on comes back as it is, with no summary', async () => {
    const first = await openTrip();
    await reopen(first);
    expect(getButton(FINISH)).toBeTruthy();
    expect(summaries).toBe(0);
  });
});

describe('a trip that did not end in a charge says its own notice, once', () => {
  const canceled = { status: 'canceled', canceled_by: RIDER_ID, cancellation_reason: 'changed_plans', version: 6 } as Partial<Ride>;
  const released = { status: 'searching', driver_id: null, version: 6 } as unknown as Partial<Ride>;

  it('canceled by the passenger, when the sync finds out first', async () => {
    await openTrip();
    server = ride(canceled);
    await profileChanged();
    await advance(35_000);
    expect(notices()).toEqual([PASSENGER_CANCELED]);
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(summaries).toBe(0);
  });

  it('released to another driver, when the sync finds out first', async () => {
    await openTrip();
    server = ride(released);
    await profileChanged();
    await advance(35_000);
    expect(notices()).toEqual([tr('trip.trip_reassigned_title', D)]);
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
  });

  it('released and finished by another driver: not this driver\'s summary', async () => {
    const first = await openTrip();
    server = ride({ ...CHARGED, driver_id: '99999999-9999-4999-8999-999999999999', version: 9 } as Partial<Ride>);
    await reopen(first);
    expect(summaries).toBe(0);
    expect(notices()).toEqual([tr('trip.trip_reassigned_title', D)]);
  });

  it('canceled while the app was closed', async () => {
    const first = await openTrip();
    server = ride(canceled);
    const second = await reopen(first);
    expect(notices()).toEqual([PASSENGER_CANCELED]);
    await reopen(second);
    expect(notices()).toHaveLength(1);
    expect(summaries).toBe(0);
  });

  it('his own cancellation with its answer lost is not put on the passenger', async () => {
    const first = await openTrip({ status: 'accepted' } as Partial<Ride>);
    backend.onPath('/rest/v1/rpc/driver_cancel_ride', () => {
      server = ride({ status: 'canceled', canceled_by: USER_ID, cancellation_reason: 'vehicle_issue', version: 6 } as Partial<Ride>);
      throw new TypeError('Network request failed');
    });
    await press(getButton(CANCEL));
    await settle();
    vi.mocked(Toast.show).mockClear();
    await reopen(first);
    expect(notices()).toEqual([tr('trip.cancel_already_closed', D)]);
  });

  it('the sync says nothing while his own cancellation travels', async () => {
    await openTrip({ status: 'accepted' } as Partial<Ride>);
    let answer: (r: Response) => void = () => {};
    backend.onPath('/rest/v1/rpc/driver_cancel_ride', () => new Promise<Response>((resolve) => {
      server = ride({ status: 'canceled', canceled_by: USER_ID, version: 6 } as Partial<Ride>);
      answer = resolve;
    }));
    await press(getButton(CANCEL));
    await profileChanged();
    await advance(10_000);
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_ID);
    expect(Toast.show).not.toHaveBeenCalled();
    answer(json({ success: true }));
    await settle();
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(notices()).toEqual([tr('trip.cancel_success', D)]);
  });

  it('his own cancellation, answered, says nothing when the app opens again', async () => {
    const first = await openTrip({ status: 'accepted' } as Partial<Ride>);
    backend.onPath('/rest/v1/rpc/driver_cancel_ride', () => {
      server = ride({ status: 'canceled', canceled_by: USER_ID, version: 6 } as Partial<Ride>);
      return json({ success: true });
    });
    await press(getButton(CANCEL));
    await settle();
    vi.mocked(Toast.show).mockClear();
    await reopen(first);
    expect(Toast.show).not.toHaveBeenCalled();
  });
});

describe('a charged trip stays pending until its summary is closed (cross-review round 1)', () => {
  const RIDE_B = '88888888-8888-4888-8888-888888888888';
  /** Several rides on the server, by id. */
  function serveRides(rides: Record<string, Ride>): void {
    backend.onPath('/rest/v1/rides', (req) => {
      if (offline) throw new TypeError('Network request failed');
      if (req.path.includes('driver_id=eq.')) {
        const active = Object.values(rides).filter((r) => ['accepted', 'in_progress'].includes(r.status) && r.driver_id === DRIVER_ID);
        return active.length ? restRowsResponse(req, active) : emptyRestResponse(req);
      }
      const row = Object.values(rides).find((r) => req.path.includes(r.id));
      return row ? restRowsResponse(req, [row]) : emptyRestResponse(req);
    });
  }

  // TG-447: the server ends the trip of a business parcel and starts its return at once, already on its way.
  it('a parcel goes back to the business: the return is said for what it is, and each trip has its summary', async () => {
    const cargo = { ride_mode: 'cargo', corporate_account_id: 'c1', payment_method: 'corporate' } as unknown as Partial<Ride>;
    await openTrip(cargo);
    const back = ride({ ...cargo, id: RIDE_B, version: 10 } as Partial<Ride>);
    const rides = { a: ride({ ...cargo, ...CHARGED, payment_method: 'corporate', version: 9 } as Partial<Ride>), b: back };
    serveRides(rides);
    await advance(6_000);
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    expect(notices()).toContain(tr('parcel.in_hand_title', D));
    expect(notices()).not.toContain(tr('trip.support_assigned_title', D));
    expect(summaryOnScreen()).toBe(false);

    rides.b = { ...back, status: 'completed', final_fare_cup: 1_900, completed_at: '2026-12-10T09:00:00Z', version: 12 } as Ride;
    await advance(6_000);
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    expect(summaryOnScreen()).toBe(true);
    await press(getButton(CLOSE));
    await settle();
    await advance(6_000);
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_ID);
    expect(summaryOnScreen()).toBe(true);
  });

  it('F1: found out in the background and closed there, the summary shows when the app opens again, once', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    await appInFront(false);
    offline = false;
    await advance(10_000);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('completed');

    await first.unmount();
    await appInFront(true);
    summaries = 0;
    const second = await reopen({ unmount: async () => {} });
    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/2[.,\s]?974/);
    expect(summaries).toBe(1);
    await press(getButton(CLOSE));
    await settle();
    await reopen(second);
    expect(summaryOnScreen()).toBe(false);
  });

  it('F1: seen and not closed, a restart brings it back; closed, it does not', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    await appInFront(false);
    offline = false;
    await advance(10_000);
    await appInFront(true);
    expect(summaryOnScreen()).toBe(true);
    const second = await reopen(first);
    expect(summaryOnScreen()).toBe(true);
    await press(getButton(CLOSE));
    await settle();
    await reopen(second);
    await advance(35_000);
    expect(summaryOnScreen()).toBe(false);
  });

  it('a notice waits for the driver too: canceled in the background, it is said on coming back, once', async () => {
    const first = await openTrip();
    await appInFront(false);
    server = ride({ status: 'canceled', canceled_by: RIDER_ID, version: 6 } as Partial<Ride>);
    await advance(10_000);
    // The ride is off the screen at once; nobody is there to read why.
    expect(useDriverRideStore.getState().activeTrip).toBeNull();
    expect(notices()).toEqual([]);
    await appInFront(true);
    expect(notices()).toEqual([PASSENGER_CANCELED]);
    await reopen(first);
    expect(notices()).toHaveLength(1);
  });

  it('F2: another ride assigned before the app opened again: both summaries, each with its amount, once', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    offline = false;
    const rides: Record<string, Ride> = {
      a: server!,
      b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>),
    };
    serveRides(rides);
    const second = await reopen(first);
    // The ride going on comes first.
    expect(useDriverRideStore.getState().activeTrip).toMatchObject({ id: RIDE_B, status: 'in_progress' });
    expect(summaries).toBe(0);

    rides.b = ride({ ...CHARGED, id: RIDE_B, final_fare_cup: 1555, version: 21 } as Partial<Ride>);
    await advance(6_000);
    await settle();
    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/1[.,\s]?555/);
    await press(getButton(CLOSE));
    await settle();
    expect(summaryOnScreen()).toBe(true);
    expect(screenText()).toMatch(/2[.,\s]?974/);
    expect(summaries).toBe(2);
    await press(getButton(CLOSE));
    await settle();
    expect(summaryOnScreen()).toBe(false);
    await reopen(second);
    await advance(35_000);
    expect(summaries).toBe(2);
  });

  it('F2: two charged rides he never saw: one after the other, in the order they were driven', async () => {
    const first = await openTrip();
    await finishWithLostAnswer();
    offline = false;
    const rides: Record<string, Ride> = { a: server!, b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>) };
    serveRides(rides);
    const second = await reopen(first);
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    await second.unmount();
    rides.b = ride({ ...CHARGED, id: RIDE_B, final_fare_cup: 1555, version: 21 } as Partial<Ride>);
    await reopen({ unmount: async () => {} });
    expect(screenText()).toMatch(/2[.,\s]?974/);
    await press(getButton(CLOSE));
    await settle();
    expect(screenText()).toMatch(/1[.,\s]?555/);
    await press(getButton(CLOSE));
    await settle();
    expect(summaryOnScreen()).toBe(false);
    expect(summaries).toBe(2);
  });

  it('F2: with the new ride on screen, a notice says what to collect of the last one and opens it, once', async () => {
    const first = await openTrip();
    await finishWithLostAnswer({ ...CHARGED, payment_method: 'mixed', cash_amount_cup: 1174 } as Partial<Ride>);
    offline = false;
    serveRides({ a: server!, b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>) });
    vi.mocked(Toast.show).mockClear();
    await reopen(first);
    await advance(30_000);
    const told = vi.mocked(Toast.show).mock.calls.map(([o]) => o as { text1?: string; text2?: string; onPress?: () => void })
      .filter((o) => o.text1 === tr('trip.previous_trip_title', D));
    expect(told).toHaveLength(1);
    expect(told[0]!.text2).toMatch(/1[.,\s]?174/);
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    told[0]!.onPress!();
    expect(router.push).toHaveBeenCalledWith(`/trip/${RIDE_ID}`);
  });

  // TG-102: nothing to collect, so the total is said in the ride's currency; what to collect is always CUP.
  it.each([
    ['tricicoin', 'Total: 2,974 TriciCoin.'],
    ['corporate', 'Total: 2,974 TriciCoin.'],
    ['cash', 'Cobra 2,974 CUP en efectivo.'],
  ])('F2: the notice of the last ride, paid with %s', async (payment_method, said) => {
    const first = await openTrip();
    await finishWithLostAnswer({ ...CHARGED, payment_method } as Partial<Ride>);
    offline = false;
    serveRides({ a: server!, b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>) });
    vi.mocked(Toast.show).mockClear();
    await reopen(first);
    await advance(30_000);
    const told = vi.mocked(Toast.show).mock.calls.map(([o]) => o as { text1?: string; text2?: string })
      .find((o) => o.text1 === tr('trip.previous_trip_title', D));
    expect(told?.text2).toContain(said);
  });

  it('F2: support replaces the charged ride while the app is open: its summary comes after the next one', async () => {
    await openTrip();
    await finishWithLostAnswer();
    const rides: Record<string, Ride> = { a: server!, b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>) };
    serveRides(rides);
    offline = false;
    await advance(6_000);
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    rides.b = ride({ ...CHARGED, id: RIDE_B, final_fare_cup: 1555, version: 21 } as Partial<Ride>);
    await advance(6_000);
    await settle();
    await press(getButton(CLOSE));
    await settle();
    expect(screenText()).toMatch(/2[.,\s]?974/);
    expect(summaries).toBe(2);
  });

  it('a ride that left without a charge, replaced by another, says nothing after the other one', async () => {
    // "El pasajero canceló el viaje" right after finishing the next ride would read as that one's.
    const first = await openTrip();
    const rides: Record<string, Ride> = {
      a: ride({ status: 'canceled', canceled_by: RIDER_ID, version: 6 } as Partial<Ride>),
      b: ride({ id: RIDE_B, status: 'in_progress', version: 20 } as Partial<Ride>),
    };
    serveRides(rides);
    const second = await reopen(first);
    rides.b = ride({ ...CHARGED, id: RIDE_B, version: 21 } as Partial<Ride>);
    await advance(6_000);
    await settle();
    vi.mocked(Toast.show).mockClear();
    await press(getButton(CLOSE));
    await advance(35_000);
    expect(Toast.show).not.toHaveBeenCalled();
    await reopen(second);
    expect(Toast.show).not.toHaveBeenCalled();
    expect(summaries).toBe(1);
  });
});

// TG-9: the package photo was refused because the ride already left that step. The sheet asks
// for the trip right away (requestTripSync) instead of leaving the old step on screen until the
// next 5 s tick.
describe('requestTripSync', () => {
  it('reads the trip now and shows the step the server has, without waiting for the poll', async () => {
    await openTrip({ status: 'arrived_at_pickup' } as Partial<Ride>);
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('arrived_at_pickup');
    server = ride({ status: 'in_progress', version: 6 });

    await act(async () => { requestTripSync(); });
    await settle();

    expect(useDriverRideStore.getState().activeTrip?.status).toBe('in_progress');
  });

  it('a trip that ended while the sheet was open goes off the screen at once', async () => {
    await openTrip({ status: 'arrived_at_pickup' } as Partial<Ride>);
    server = ride({ status: 'canceled', canceled_at: new Date().toISOString(), version: 6 } as Partial<Ride>);

    await act(async () => { requestTripSync(); });
    await settle();

    expect(notices()).toContain(PASSENGER_CANCELED);
  });
});
