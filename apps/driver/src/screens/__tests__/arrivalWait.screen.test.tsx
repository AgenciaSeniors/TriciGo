// ============================================================
// The driver taps «Llegué» where the GPS places him 100 to 500 m from the point, and waits for the
// passenger to confirm (TG-403; the server side is TG-160, 00783).
//
// Seen on a phone before this: the notice said «Estás a 260m» next to a title with 438 m, the way to
// call the passenger was out of view, «Pasajero confirmó» came from a time that changed on the row
// (it stayed silent if the app was in the background when it changed), and on the server of today,
// where the yes of the pickup stays on the row, the wait of the destination never showed.
//
// These tests render the real trip sheet with its real hooks (the sync, the step, the arrival) against
// a server that behaves as each version does: `today`, without the request's UUID, and `with 00783`.
// ============================================================

import { act } from 'react';
import { AppState, Dimensions, Linking, type AppStateStatus } from 'react-native';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import type { NavigationRouteResult } from '@tricigo/utils';
import { formatDistance, haversineDistance } from '@tricigo/utils';
import { advance, flush, getButton, press, queryAllButtons, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { midnightEmber } from '@tricigo/theme';
import { contrast as contrastOf, toHex } from '../../../../client/src/__tests__/contrast';
import { allClasses, backgroundBehind, compileNativewind, contrast, hex, over, parseColor, textColor } from './support/nativewindColors';

vi.mock('react-native', async (original) =>
  (await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn(() => () => {}), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({ demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}) }));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
const nav = vi.hoisted(() => ({ route: null as unknown }));
vi.mock('@tricigo/utils', async (original) => ({ ...await original<typeof import('@tricigo/utils')>(), fetchNavigationRoute: vi.fn(async () => nav.route) }));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return { ...actual, rideService: { ...actual.rideService, subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })), subscribeToWaypoints: vi.fn(() => ({ unsubscribe: vi.fn() })) } };
});

import { __forgetTripNotices, requestTripSync, useDriverRideInit } from '@/hooks/useDriverRide';
import { DriverTripView } from '@/components/DriverTripView';
import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
import { __resetPendingTripStep } from '@/services/pendingTripStep';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import { useLocationStore } from '@/stores/location.store';
import { arrivalPanelMaxHeight, STEP_ACTION_H, tripSheetTopInset } from '@/utils/tripSheet';

const A = { user: '11111111-1111-4111-8111-111111111111', driver: '22222222-2222-4222-8222-222222222222' };
const B = { user: '11111111-1111-4111-8111-1111111111bb', driver: '22222222-2222-4222-8222-2222222222bb' };
const RIDE_A = '33333333-3333-4333-8333-333333333333';
const RIDE_B = '33333333-3333-4333-8333-3333333333bb';
const D = { ns: 'driver' };
const text = (key: string, extra: Record<string, unknown> = {}) => tr(`trip.${key}`, { ...D, ...extra });

// An east–west street at latitude 23.13; the destination is about 3.4 km east of the pickup.
const LAT = 23.13;
const M_PER_DEG = ((6_371_000 * Math.PI) / 180) * Math.cos((LAT * Math.PI) / 180);
const PICKUP = { latitude: LAT, longitude: -82.38 };
const DROPOFF = { latitude: LAT, longitude: -82.347 };
const westOf = (p: { latitude: number; longitude: number }, meters: number) => ({ latitude: p.latitude, longitude: p.longitude - meters / M_PER_DEG });

type Version = 'today' | 'with 00783';
const VERSIONS: Version[] = ['today', 'with 00783'];

/** What the two versions of the server do with «Llegué», the passenger's answer and the reads of the ride. */
function makeServer(version: Version, overrides: Partial<Ride> = {}) {
  const named = version === 'with 00783';
  const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();
  const noRequest = named
    ? { gps_override_request_id: null, gps_override_target: null, gps_override_requested_at: null, gps_override_confirmed_at: null, gps_override_rejection_id: null, gps_override_rejected_at: null }
    : {};
  const server = {
    row: {
      id: RIDE_A, driver_id: A.driver, customer_id: '44444444-4444-4444-8444-444444444444', status: 'in_progress', version: 10,
      service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash', requester_rides_along: true,
      pickup_address: 'Calle 23', dropoff_address: 'Hotel Nacional', pickup_location: PICKUP, dropoff_location: DROPOFF,
      // What a read of the ride brings: the app builds both locations from these.
      pickup_lat: PICKUP.latitude, pickup_lng: PICKUP.longitude, dropoff_lat: DROPOFF.latitude, dropoff_lng: DROPOFF.longitude,
      estimated_distance_m: 3400, estimated_duration_s: 600, estimated_fare_cup: 2600, tip_amount: 0,
      created_at: ago(1500), accepted_at: ago(1400), pickup_at: ago(900), gps_override_requested_at: null, gps_override_confirmed_at: null,
      ...noRequest, ...overrides,
    } as unknown as Ride,
    /** How many requests the passenger was sent. */
    asked: 0,
    write(fields: Partial<Ride>) {
      server.row = { ...server.row, ...fields, version: (server.row.version ?? 0) + 1 } as Ride;
    },
    yes() { server.write({ gps_override_confirmed_at: new Date().toISOString() }); },
    no() { server.write({ gps_override_rejection_id: 'c0ffee00-1234-4abc-9def-0123456789ab', gps_override_rejected_at: new Date().toISOString() } as Partial<Ride>); },
    step(req: FakeRequest): Response {
      const b = req.body as { p_new_status: Ride['status']; p_driver_lat: number; p_driver_lng: number };
      const target = b.p_new_status === 'arrived_at_pickup' ? 'pickup' : b.p_new_status === 'arrived_at_destination' ? 'destination' : null;
      const row = server.row;
      const at = target === 'pickup' ? row.pickup_location : row.dropoff_location;
      const distance = target ? haversineDistance({ latitude: b.p_driver_lat, longitude: b.p_driver_lng }, at as never) : 0;
      const yesAt = Date.parse(row.gps_override_confirmed_at ?? '');
      const fresh = Date.now() - yesAt < 5 * 60_000 && (!named || row.gps_override_target === target);
      if (!target || distance <= 100 || fresh) {
        server.write({ status: b.p_new_status, ...noRequest } as Partial<Ride>);
        return json({ success: true, ride_version: server.row.version, ride_status: server.row.status });
      }
      if (!named || !row.gps_override_request_id || row.gps_override_target !== target || row.gps_override_confirmed_at) {
        server.asked += 1;
        server.write({ gps_override_requested_at: new Date().toISOString(), ...(named ? {
          gps_override_request_id: `5a2f6c1e-9b0d-4f7e-8a1c-00000000000${server.asked}`, gps_override_target: target,
          gps_override_confirmed_at: null, gps_override_rejection_id: null, gps_override_rejected_at: null,
        } : {}) } as Partial<Ride>);
      }
      const now = server.row;
      return json({ success: false, gated: true, reason: 'pending_rider_confirmation', target, threshold_m: 100, distance_m: Math.round(distance),
        ride_version: now.version, ride_status: now.status, ...(named ? { request_id: now.gps_override_request_id, requested_at: now.gps_override_requested_at,
          answer: now.gps_override_rejection_id ? 'rejected' : 'pending', rejection_id: now.gps_override_rejection_id } : {}) });
    },
    eligibility(): Response {
      if (!named) return json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 });
      const r = server.row;
      return json({ manual_enabled: false, eligible: false, reason: 'manual_arrival_disabled', request_id: r.gps_override_request_id, target: r.gps_override_target,
        answer: r.gps_override_confirmed_at ? 'confirmed' : r.gps_override_rejection_id ? 'rejected' : r.gps_override_request_id ? 'pending' : null,
        rejection_id: r.gps_override_rejection_id, ride_version: r.version, ride_status: r.status, remaining_s: 0 });
    },
  };
  return server;
}

let backend: FakeSupabase;
let server: ReturnType<typeof makeServer>;
/** The line is down for everything. */
let offline = false;
let riderPhone: string | null;
/** A step whose answer the test lets go. */
let heldStep: ((answer: () => Response) => void) | null;
let holdSteps = false;
const appListeners = new Set<(s: AppStateStatus) => void>();
let appState: AppStateStatus = 'active';

const STEPS = ['update_ride_status_versioned', 'update_ride_status_v2'];
const stepCalls = () => backend.requests.filter((r) => STEPS.some((s) => r.path.startsWith(`/rest/v1/rpc/${s}`)));
const toasts = () => vi.mocked(Toast.show).mock.calls.map(([o]) => o as { text1?: string; text2?: string });
const toldYes = () => toasts().filter((o) => o.text1 === text('rider_confirmed_arrival_title')).length;
const saidWaiting = () => toasts().filter((o) => o.text1 === text('arrival_waiting_no_distance')).length;
const panel = () => document.querySelector<HTMLElement>('[data-testid="arrival-wait"]');
const panelText = () => panel()?.textContent ?? '';
const footer = () => document.querySelector<HTMLElement>('[data-testid="sheet-footer"]')!;
const stepButton = () => footer().querySelector<HTMLElement>('[data-testid^="trip-step-action"]')!;
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
/** With 00783 the sheet says the yes; on the server of today there is only the notice, as before. */
const expectYesOnSheet = (version: Version) => (version === 'today' ? expect(panel()).toBeNull() : expect(panelText()).toContain(text('rider_confirmed_arrival_title')));
/** What the 5 s poll does, now. */
const poll = async () => { await act(async () => { requestTripSync(); }); await settle(); };
const moveTo = async (p: { latitude: number; longitude: number }) => { await act(async () => { useLocationStore.setState({ ...p, heading: null }); }); await flush(); };
const change = async (next: AppStateStatus) => {
  appState = next;
  await act(async () => { for (const fn of [...appListeners]) fn(next); });
  await settle();
};

function signIn(who: typeof A): void {
  useAuthStore.setState({ user: { id: who.user, full_name: 'QA Triciclo', role: 'driver' } as never, isInitialized: true } as never);
  useDriverStore.setState({ profile: { id: who.driver, user_id: who.user, status: 'approved', is_online: true } as never, isOnline: true } as never);
}

function Trip() { useDriverRideInit(); return <DriverTripView />; }

/** The trip on screen, the driver 260 m from the destination (or wherever it says). */
async function open(version: Version, overrides: Partial<Ride> = {}, from = westOf(DROPOFF, 260)) {
  server = makeServer(version, overrides);
  useLocationStore.setState({ ...from, heading: null });
  useDriverRideStore.getState().setActiveTrip(server.row);
  await renderScreen(Trip);
  await settle();
}
/** A tap on «Llegué», more than the second apart that a double tap is told from. */
const arrive = async (label = text('action_arrived_destination')) => { await advance(1_000); await press(getButton(label)); await settle(); };
/** The distances written in a text: «338 m», «1.2 km», not «2 min». */
const distancesIn = (said: string) => [...said.matchAll(/(\d[\d.,]*) (m|km)(?![a-z])/g)].map((m) => `${m[1]} ${m[2]}`);

beforeEach(async () => {
  __forgetPendingRideCloses();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T15:00:00Z'));
  offline = false;
  riderPhone = '+12025550101';
  heldStep = null;
  holdSteps = false;
  nav.route = null;
  appState = 'active';
  appListeners.clear();
  vi.spyOn(AppState, 'currentState', 'get').mockImplementation(() => appState);
  vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (s: AppStateStatus) => void) => {
    appListeners.add(fn);
    return { remove: () => appListeners.delete(fn) };
  }) as never);
  __forgetTripNotices();
  await __resetPendingTripStep();
  __resetStatusTransitionBuffer();
  __resetVersionedRpcs();
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  backend = installFakeSupabase();
  await backend.signIn({ id: A.user });
  signIn(A);
  const online = (answer: (req: FakeRequest) => Response | Promise<Response>) => (req: FakeRequest) => {
    if (offline) throw new TypeError('Network request failed');
    return answer(req);
  };
  backend.onPath('/rest/v1/', online((req) => emptyRestResponse(req)));
  backend.onPath('/rest/v1/rpc/', online(() => json(null)));
  backend.onPath('/rest/v1/rides', online((req) => restRowsResponse(req, [server.row])));
  backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', online(() => server.eligibility()));
  backend.onPath('/rest/v1/rpc/get_ride_party_profiles', online((req) => restRowsResponse(req, [{ rider_name: 'Ana', rider_avatar_url: null, rider_rating: 4.8 }])));
  backend.onPath('/rest/v1/rpc/get_ride_contact_info', online((req) => restRowsResponse(req, [{ rider_phone: riderPhone, driver_phone: null }])));
  for (const rpc of STEPS) {
    backend.onPath(`/rest/v1/rpc/${rpc}`, online((req) => {
      if (!holdSteps) return server.step(req);
      return new Promise<Response>((resolve) => { const answer = server.step(req); heldStep = (over) => resolve(over ? over() : answer); });
    }));
  }
});

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------
describe.each(VERSIONS)('the wait at the destination, server %s', (version) => {
  it('is pinned over the step button, which neither moves nor is replaced while the passenger answers', async () => {
    await open(version);
    const button = stepButton();
    const last = footer().lastElementChild!;
    expect(last.contains(button)).toBe(true);
    expect(panel()).toBeNull();

    await arrive();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    // The footer hangs from the bottom and the panel goes over the button: it is still the last thing of the
    // footer, and the same one, so a finger already on it does not lose it.
    expect(footer().contains(panel())).toBe(true);
    expect(footer().lastElementChild).toBe(last);
    expect(stepButton()).toBe(button);
    expect(panel()!.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // And the call is the last thing of the panel: the manual action comes later, over it.
    expect([...panel()!.querySelectorAll('[data-testid]')].at(-1)!.getAttribute('data-testid')).toBe('arrival-call');

    server.yes();
    await poll();
    expectYesOnSheet(version);
    expect(stepButton()).toBe(button);
    expect(footer().lastElementChild).toBe(last);
  });

  it('never takes the place of the step button: past the room left it scrolls inside itself', async () => {
    vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 568, scale: 2, fontScale: 2 });
    await open(version);
    await arrive();
    // With the text at 200 % on a small phone the panel is taller than the room, and it used to push the button off the screen.
    const room = arrivalPanelMaxHeight({ windowH: 568, topInset: tripSheetTopInset(0), bottomInset: 0 }, STEP_ACTION_H);
    expect(room).toBeGreaterThan(0);
    expect(getComputedStyle(panel()!).maxHeight).toBe(`${room}px`);
    expect(['auto', 'scroll', 'hidden']).toContain(getComputedStyle(panel()!).overflowY);
    expect(panel()!.contains(stepButton())).toBe(false);
  });

  it('says one distance, the one of the title, and the reason in words', async () => {
    await open(version);
    await arrive();
    const said = `${screenText()} ${toasts().map((o) => `${o.text1} ${o.text2 ?? ''}`).join(' ')}`;
    // 260 m in a straight line, which is what holds the arrival; 338 m on the road, in the title and in the wait.
    expect(distancesIn(said).length).toBeGreaterThanOrEqual(2);
    expect(new Set(distancesIn(said))).toEqual(new Set([formatDistance(338)]));
    expect(panelText()).toContain(text('arrival_waiting', { distance: formatDistance(338) }));
    expect(panelText()).toContain(text('arrival_waiting_reason'));
    // The notice of the tap is short enough for its one line, and has no number either.
    expect(toasts().at(-1)).toMatchObject({ text1: text('arrival_waiting_no_distance'), text2: text('arrival_asked') });

    // Moving moves both at once.
    await moveTo(westOf(DROPOFF, 200));
    expect(panelText()).toContain(text('arrival_waiting', { distance: formatDistance(260) }));
    expect(screenText()).not.toContain(formatDistance(338));
  });

  it('calls the passenger from the wait, and offers no call without a phone', async () => {
    const dial = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await open(version);
    await arrive();
    const call = panel()!.querySelector<HTMLElement>('[data-testid="arrival-call"]')!;
    expect(call.textContent).toContain(text('call_passenger'));
    expect(call.getAttribute('role')).toBe('button');
    await press(call);
    expect(dial.mock.calls).toEqual([['tel:+12025550101']]);

    // Confirmed: nothing left to ask him.
    server.yes();
    await poll();
    expect(document.querySelector('[data-testid="arrival-call"]')).toBeNull();
  });

  it('without a phone, the wait has no call and nothing breaks', async () => {
    riderPhone = null;
    await open(version);
    await arrive();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    expect(panel()!.querySelector('[data-testid="arrival-call"]')).toBeNull();
  });

  it('the yes is told once, however many times it is read, and the next «Llegué» goes through', async () => {
    await open(version);
    await arrive();
    expect(stepButton().getAttribute('data-testid')).toBe('trip-step-action-secondary');
    server.yes();
    await poll();
    expect(toldYes()).toBe(1);
    expect(toasts().at(-1)).toMatchObject({ text1: text('rider_confirmed_arrival_title'), text2: text('rider_confirmed_arrival_sub_destination') });
    expectYesOnSheet(version);
    if (version === 'with 00783') {
      // The sheet says the same, and the step leads again, still 260 m away.
      expect(panelText()).toContain(text('rider_confirmed_arrival_sub_destination'));
      expect(stepButton().getAttribute('data-testid')).toBe('trip-step-action-primary');
    }

    for (let i = 0; i < 3; i++) await poll();
    // Something else of the ride changes: it is not another yes.
    server.write({ estimated_fare_cup: 2700 } as Partial<Ride>);
    await poll();
    await advance(15_000);
    expect(toldYes()).toBe(1);

    await arrive();
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('arrived_at_destination');
    expect(panel()).toBeNull();
    expect(server.asked).toBe(1);
  });

  it('two taps in a row send one arrival', async () => {
    holdSteps = true;
    await open(version);
    const button = getButton(text('action_arrived_destination'));
    await press(button);
    await press(button);
    expect(stepCalls()).toHaveLength(1);
    heldStep!(undefined as never);
    await settle();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    expect(server.asked).toBe(1);
  });

  it('an older read that arrives late does not take the yes back', async () => {
    await open(version);
    await arrive();
    const before = server.row;
    server.yes();
    await poll();
    expect(toldYes()).toBe(1);
    await act(async () => { const s = useDriverRideStore.getState(); s.applyServerTrip(before, s.tripTicket()); });
    await settle();
    expectYesOnSheet(version);
    await poll();
    expect(toldYes()).toBe(1);
  });

  it('with no line the wait stays, and the yes is told when the line comes back', async () => {
    await open(version);
    await arrive();
    offline = true;
    server.yes();
    await poll();
    await advance(10_000);
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    expect(panel()!.querySelector('[data-testid="arrival-call"]')).not.toBeNull();
    expect(toldYes()).toBe(0);
    offline = false;
    await poll();
    expect(toldYes()).toBe(1);
  });

  it('within 100 m there is nothing to wait for: the panel goes and the step leads', async () => {
    await open(version);
    await arrive();
    expect(panel()).not.toBeNull();
    await moveTo(westOf(DROPOFF, 60));
    expect(panel()).toBeNull();
    expect(stepButton().getAttribute('data-testid')).toBe('trip-step-action-primary');
    await moveTo(westOf(DROPOFF, 260));
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
  });

  it('another ride that comes on screen with a yes is not announced, and the first one is not told again', async () => {
    await open(version);
    await arrive();
    server.yes();
    await poll();
    expect(toldYes()).toBe(1);
    const first = server.row;
    // Support takes this ride from him and gives him another, whose passenger already said yes.
    const asked = new Date(Date.now() - 20_000).toISOString();
    server.row = { ...first, id: RIDE_B, version: 40, gps_override_requested_at: asked, gps_override_confirmed_at: new Date().toISOString(),
      ...(version === 'with 00783' ? { gps_override_request_id: '99999999-9999-4999-8999-999999999999' } : {}) } as Ride;
    await poll();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    expectYesOnSheet(version);
    expect(toldYes()).toBe(1);
    // Something of it changes: it is still not news.
    server.write({ estimated_fare_cup: 2700 } as Partial<Ride>);
    await poll();
    expect(toldYes()).toBe(1);
    // And the first one comes back.
    server.row = { ...first, version: 42 };
    await poll();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_A);
    await poll();
    expect(toldYes()).toBe(1);
  });

  it('another driver who signs in on this phone gets neither the notice nor the call of the first one', async () => {
    const dial = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await open(version);
    await arrive();
    const rideOfA = server;
    // A signs out in the middle of the wait; B signs in, with a trip of his own that waits for nobody.
    rideOfA.yes();
    await act(async () => { useDriverRideStore.getState().reset(); });
    server = makeServer(version, { id: RIDE_B, driver_id: B.driver, version: 40 });
    riderPhone = '+12025550102';
    await act(async () => { signIn(B); });
    await settle();
    expect(useDriverRideStore.getState().activeTrip?.id).toBe(RIDE_B);
    expect(toldYes()).toBe(0);
    expect(panel()).toBeNull();
    await arrive();
    await press(panel()!.querySelector<HTMLElement>('[data-testid="arrival-call"]')!);
    expect(dial.mock.calls).toEqual([['tel:+12025550102']]);
  });
});

// ---------------------------------------------------------------------------------------------
// The yes tied to its request, on the sheet and in the notice: the server has to name the request.
describe('the yes, server with 00783', () => {
  const version: Version = 'with 00783';
  it('a yes that reaches the screen before the answer of the tap is told after it, and never as a wait', async () => {
    holdSteps = true;
    await open(version);
    await press(getButton(text('action_arrived_destination')));
    // The passenger answers while the answer of the tap is still on its way.
    server.yes();
    await poll();
    // His own tap is travelling: «toca Llegué» would be about a tap he just made.
    expect(toldYes()).toBe(0);
    heldStep!(undefined as never);
    await settle();
    expect(toldYes()).toBe(1);
    expect(saidWaiting()).toBe(0);
    expect(panelText()).toContain(text('rider_confirmed_arrival_title'));
  });

  it('with the app away the yes waits for the driver: read there or on the way back, it is told once', async () => {
    await open(version);
    await arrive();
    // The poll still runs in the background, and reads the yes.
    await change('background');
    server.yes();
    await poll();
    expect(toldYes()).toBe(0);
    await change('active');
    expect(toldYes()).toBe(1);
    await change('background');
    await change('active');
    expect(toldYes()).toBe(1);
  });

  it('a yes given while the phone slept is told on the way back, by the sync', async () => {
    await open(version);
    await arrive();
    await change('background');
    server.yes();
    // No poll in between: the sync of the app coming back is the first to read it.
    await change('active');
    expect(toldYes()).toBe(1);
    expect(panelText()).toContain(text('rider_confirmed_arrival_title'));
  });

  it('the yes runs out after 5 minutes: the sheet stops saying it, and the next «Llegué» asks again', async () => {
    await open(version);
    await arrive();
    server.yes();
    await poll();
    expect(panelText()).toContain(text('rider_confirmed_arrival_title'));
    await advance(5 * 60_000);
    expect(panel()).toBeNull();
    expect(stepButton().getAttribute('data-testid')).toBe('trip-step-action-secondary');
    await arrive();
    expect(server.asked).toBe(2);
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    server.yes();
    await poll();
    // Another request, another yes.
    expect(toldYes()).toBe(2);
  });
});

// ---------------------------------------------------------------------------------------------
describe('this driver app with the passenger app and the server of today', () => {
  /** What the passenger app already on the phones asks (1.8.1): a request, and no yes on the row, from any time. */
  const passengerIsAsked = () => !!server.row.gps_override_requested_at && !server.row.gps_override_confirmed_at;
  const ago = (s: number) => new Date(Date.now() - s * 1000).toISOString();

  it.each(VERSIONS)('server %s: the sheet only waits for a passenger who has the question on his phone', async (version) => {
    // A yes at the pickup, given long ago. The server of today keeps it on the row; the one with 00783 clears it.
    const pickupYes = { gps_override_requested_at: ago(960), gps_override_confirmed_at: ago(950), pickup_at: ago(900) };
    await open(version, version === 'today' ? pickupYes : { pickup_at: pickupYes.pickup_at });
    for (let i = 0; i < 2; i++) {
      await arrive();
      await poll();
      expect(server.row.status).toBe('in_progress');
      expect({ sheetWaits: panelText().includes(text('arrival_waiting_no_distance')), passengerIsAsked: passengerIsAsked() })
        .toEqual(version === 'today' ? { sheetWaits: false, passengerIsAsked: false } : { sheetWaits: true, passengerIsAsked: true });
    }
  });

  it('server today, nobody asked at the pickup: he has the question, and the sheet waits', async () => {
    await open('today');
    await arrive();
    await poll();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    expect(passengerIsAsked()).toBe(true);
  });

  it.each(VERSIONS)('server %s: a yes at the pickup, the ride started, and «Llegué» 260 m away before 5 minutes', async (version) => {
    await open(version, { status: 'arrived_at_pickup', gps_override_requested_at: ago(120), gps_override_confirmed_at: ago(110), pickup_at: null,
      ...(version === 'today' ? {} : { gps_override_requested_at: null, gps_override_confirmed_at: null }) } as Partial<Ride>);
    server.write({ status: 'in_progress', pickup_at: ago(100) } as Partial<Ride>);
    await poll();
    // Nothing about a yes nobody gave for this point, before or after the tap.
    expect(panel()).toBeNull();
    expect(toldYes()).toBe(0);
    await arrive();
    if (version === 'today') {
      // The server of today takes the yes of the pickup here too, with any version of the app. Only 00783 closes it.
      expect(server.row.status).toBe('arrived_at_destination');
      expect(saidWaiting()).toBe(0);
    } else {
      expect(server.row.status).toBe('in_progress');
      expect(passengerIsAsked()).toBe(true);
      expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    }
    expect(toldYes()).toBe(0);
  });

  it('server today: asked at the pickup and answered during the ride, the driver is told, because the server will take it', async () => {
    await open('today', { gps_override_requested_at: ago(120), pickup_at: ago(100) });
    expect(passengerIsAsked()).toBe(true);
    server.yes();
    await poll();
    expect(toldYes()).toBe(1);
    await poll();
    expect(toldYes()).toBe(1);
    await arrive();
    expect(server.row.status).toBe('arrived_at_destination');
  });
});

// ---------------------------------------------------------------------------------------------
describe('the yes of the pickup and the wait at the destination', () => {
  it.each(VERSIONS)('server %s: the app closed and opened again', async (version) => {
    await open(version, { gps_override_requested_at: new Date(Date.now() - 20_000).toISOString(),
      ...(version === 'today' ? {} : { gps_override_request_id: '5a2f6c1e-9b0d-4f7e-8a1c-000000000001', gps_override_target: 'destination' }) } as Partial<Ride>);
    expect(useDriverRideStore.getState().arrivalWait).toBeNull();
    // With 00783 the row says who it waits for. Without it the row cannot tell: as before, the next «Llegué» asks again.
    expect(panelText().includes(text('arrival_waiting_no_distance'))).toBe(version === 'with 00783');
    await arrive();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
  });

  it.each(VERSIONS)('server %s: at the pickup the wait names that button, and its yes is told once', async (version) => {
    await open(version, { status: 'driver_en_route', pickup_at: null } as Partial<Ride>, westOf(PICKUP, 260));
    await arrive(text('action_arrived'));
    expect(panelText()).toContain(text('arrival_waiting', { distance: formatDistance(338) }));
    server.yes();
    await poll();
    expect(toasts().at(-1)).toMatchObject({ text1: text('rider_confirmed_arrival_title'), text2: text('rider_confirmed_arrival_sub_pickup') });
    expectYesOnSheet(version);
    await arrive(text('action_arrived'));
    expect(useDriverRideStore.getState().activeTrip?.status).toBe('arrived_at_pickup');
    expect(toldYes()).toBe(1);
  });

  it('within 100 m of the pickup nobody is waited for either', async () => {
    await open('with 00783', { status: 'driver_en_route', pickup_at: null } as Partial<Ride>, westOf(PICKUP, 260));
    await arrive(text('action_arrived'));
    expect(panel()).not.toBeNull();
    await moveTo(westOf(PICKUP, 60));
    expect(panel()).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
it('a stop still to make takes the step: the wait of the destination steps aside, and comes back after it', async () => {
  const stop = { id: 'stop-1', ride_id: RIDE_A, sort_order: 1, address: 'Calle L', latitude: LAT, longitude: -82.35, arrived_at: '2026-12-23T14:59:00Z', departed_at: null };
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([stop]));
  await open('with 00783', { gps_override_request_id: '5a2f6c1e-9b0d-4f7e-8a1c-000000000001', gps_override_target: 'destination',
    gps_override_requested_at: new Date(Date.now() - 20_000).toISOString() } as Partial<Ride>);
  const leave = tr('trip.depart_from_stop', { ...D, n: 1 });
  expect(queryAllButtons(leave)).toHaveLength(1);
  expect(panel()).toBeNull();
  await press(getButton(leave));
  await settle();
  expect(queryAllButtons(text('action_arrived_destination'))).toHaveLength(1);
  expect(panelText()).toContain(text('arrival_waiting_no_distance'));
});

it.each(VERSIONS)('server %s: asked again after a yes that ran out, the notice is said even if the answer has no version', async (version) => {
  await open(version);
  await arrive();
  server.yes();
  await poll();
  await advance(5 * 60_000);
  vi.mocked(Toast.show).mockClear();
  // Without update_ride_status_versioned (00731) nothing tells the row on screen is older than the answer.
  for (const rpc of STEPS) {
    backend.onPath(`/rest/v1/rpc/${rpc}`, async (req) => {
      const { ride_version: _v, ...answer } = (await server.step(req).json()) as Record<string, unknown>;
      return json(answer);
    });
  }
  await press(getButton(text('action_arrived_destination')));
  await settle();
  expect(server.asked).toBe(2);
  expect(saidWaiting()).toBe(1);
});

it('a yes is not promised farther than the server with 00783 takes it, and comes back nearer', async () => {
  await open('with 00783');
  await arrive();
  server.yes();
  await poll();
  await moveTo(westOf(DROPOFF, 700));
  expect(panel()).toBeNull();
  expect(stepButton().getAttribute('data-testid')).toBe('trip-step-action-secondary');
  await moveTo(westOf(DROPOFF, 300));
  expect(panelText()).toContain(text('rider_confirmed_arrival_title'));
});

it('a yes read when he is already too far is told, without sending him to a button the server refuses', async () => {
  await open('with 00783');
  await arrive();
  await moveTo(westOf(DROPOFF, 700));
  server.yes();
  await poll();
  expect(toldYes()).toBe(1);
  expect(toasts().at(-1)!.text2).toBeUndefined();
});

it('once the passenger agreed to go on without GPS, nobody is waited for', async () => {
  await open('today');
  await arrive();
  server.write({ driver_gps_status: 'rider_consented' } as Partial<Ride>);
  await poll();
  expect(panel()).toBeNull();
});

// ---------------------------------------------------------------------------------------------
describe('a no from the passenger (00783)', () => {
  it('says so with the call at hand, a tap repeats it instead of «Esperando», and a yes after it wins', async () => {
    await open('with 00783');
    await arrive();
    server.no();
    await poll();
    expect(panelText()).toContain(text('arrival_rejected_destination'));
    expect(panelText()).not.toContain(text('arrival_waiting_reason'));
    expect(panel()!.querySelector('[data-testid="arrival-call"]')).not.toBeNull();

    vi.mocked(Toast.show).mockClear();
    await arrive();
    // The server keeps the no: nobody was asked again.
    expect(server.asked).toBe(1);
    expect(toasts()).toEqual([expect.objectContaining({ text1: text('arrival_rejected_destination'), text2: text('arrival_rejected_help') })]);
    expect(panelText()).toContain(text('arrival_rejected_destination') + text('arrival_rejected_help'));

    server.yes();
    await poll();
    expect(toldYes()).toBe(1);
    expect(panelText()).toContain(text('rider_confirmed_arrival_title'));
    expect(panelText()).not.toContain(text('arrival_rejected_destination'));
  });
});

// ---------------------------------------------------------------------------------------------
describe('a ride booked for someone else', () => {
  const guest = { requester_rides_along: false } as Partial<Ride>;
  const contact = (over: Record<string, unknown>) => backend.onPath('/rest/v1/rpc/get_ride_guest_details', (req) => restRowsResponse(req, [over]));

  it('waits for, and calls, the person who booked: only that one can answer in the app', async () => {
    const dial = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    contact({ passenger_display_name: 'Luis', passenger_phone: '+12025550103', requester_phone: '+12025550104' });
    await open('with 00783', guest);
    await arrive();
    expect(panelText()).toContain(tr('guest_ride.arrival_waiting_reason', D));
    const call = panel()!.querySelector<HTMLElement>('[data-testid="arrival-call"]')!;
    expect(call.textContent).toContain(tr('guest_ride.call_requester', D));
    await press(call);
    expect(dial.mock.calls).toEqual([['tel:+12025550104']]);
    const guestText = (key: string) => tr(`guest_ride.${key}`, D);
    expect(toasts().at(-1)).toMatchObject({ text1: text('arrival_waiting_no_distance'), text2: guestText('arrival_asked') });
    server.no();
    await poll();
    expect(panelText()).toContain(guestText('arrival_rejected') + guestText('arrival_rejected_help'));
    // And the notice of a yes names who gave it too, not a passenger who has no way to answer.
    server.yes();
    await poll();
    expect(toasts().at(-1)).toMatchObject({ text1: guestText('arrival_confirmed'), text2: text('rider_confirmed_arrival_sub_destination') });
    expect(panelText()).toContain(guestText('arrival_confirmed'));
    for (const key of ['arrival_waiting_reason', 'arrival_asked', 'arrival_rejected_destination', 'rider_confirmed_arrival_title']) {
      expect(panelText() + toasts().map((o) => `${o.text1} ${o.text2}`).join(' ')).not.toContain(text(key));
    }
  });

  it('without the phone of who booked there is no call: the person in the car cannot answer', async () => {
    contact({ passenger_display_name: 'Luis', passenger_phone: '+12025550103', requester_phone: null });
    await open('with 00783', guest);
    await arrive();
    expect(panelText()).toContain(text('arrival_waiting_no_distance'));
    expect(panel()!.querySelector('[data-testid="arrival-call"]')).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
describe('the one distance, with a pin off the road', () => {
  // The street ends 200 m short of the pin (a hotel's grounds): the arrival is held all along it.
  const roadEnd = westOf(DROPOFF, 200);
  const route = (from: { latitude: number; longitude: number }): NavigationRouteResult => {
    const coordinates: [number, number][] = Array.from({ length: 11 }, (_, k) => [LAT, from.longitude + ((roadEnd.longitude - from.longitude) * k) / 10]);
    const distance_m = haversineDistance(from, roadEnd);
    const step = (maneuver_type: string, m: number, i: number) => ({ distance_m: m, duration_s: m / 7, name: 'Calle Real', maneuver_type, maneuver_modifier: '',
      maneuver_location: coordinates[i]!, geometry: coordinates.slice(i) });
    return { coordinates, distance_m, duration_s: distance_m / 7, steps: [step('depart', distance_m, 0), step('arrive', 0, 10)] } as unknown as NavigationRouteResult;
  };

  it('the title, the navigation and the wait say the same, never less than what holds the arrival', async () => {
    const from = westOf(DROPOFF, 250);
    nav.route = route(from);
    await open('today', {}, from);
    await arrive();
    const remaining = () => document.querySelector('[data-testid="nav-remaining"]')?.textContent ?? '';
    // 50 m of street and 200 m past it. It used to be «50 m».
    const expected = formatDistance(Math.round(50 + 200 * 1.3));
    expect(remaining()).toContain(expected);
    expect(panelText()).toContain(text('arrival_waiting', { distance: expected }));
    // Everywhere on the screen, the title included. The other number is the banner's next maneuver, on the street.
    expect(distancesIn(screenText()).filter((d) => d === expected).length).toBeGreaterThanOrEqual(3);
    expect(new Set(distancesIn(screenText()))).toEqual(new Set([formatDistance(50), expected]));
  });

  it.each([5, 10])('turning in 40 m before the road ends, a position every %d m: it goes down all the way, with no jump', async (every) => {
    // The pin is 195 m north of the end of the street.
    const pin = { latitude: LAT + 195 / 111_195, longitude: roadEnd.longitude };
    const from = westOf(roadEnd, 40);
    nav.route = route(from);
    await open('with 00783', { dropoff_lat: pin.latitude, dropoff_lng: pin.longitude, dropoff_location: pin } as Partial<Ride>, from);
    await arrive();
    const steps = Math.ceil(haversineDistance(from, pin) / every);
    const read: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const at = { latitude: from.latitude + ((pin.latitude - from.latitude) * i) / steps, longitude: from.longitude + ((pin.longitude - from.longitude) * i) / steps };
      if (haversineDistance(at, pin) <= 100) break; // From here «Llegué» goes through and there is no wait.
      // A phone gives a position a second: time enough for the navigation to ask for another route.
      await moveTo(at);
      await advance(1_000);
      const [shown] = distancesIn(panelText());
      expect(shown).toBeDefined();
      read.push(Number(shown!.split(' ')[0]));
    }
    expect(read.length).toBeGreaterThan(8);
    expect(read[0]).toBeGreaterThan(280);
    for (let i = 1; i < read.length; i++) {
      expect(read[i], read.join(', ')).toBeLessThanOrEqual(read[i - 1]!);
      expect(read[i - 1]! - read[i]!, read.join(', ')).toBeLessThanOrEqual(every * 3);
    }
  });
});

// ---------------------------------------------------------------------------------------------
describe.each(['light', 'dark'] as const)('on its navy panel, with the phone in the %s theme', (scheme) => {
  /** Every text of the panel, against what is really behind it. */
  async function readable() {
    const nw = await compileNativewind(allClasses(document.body));
    const texts = [...panel()!.querySelectorAll('*')].filter((el) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent!.trim()));
    for (const el of texts) {
      // An icon of the font stands for itself: 3:1. The texts here are 14 dp or less: 4.5:1.
      const bg = backgroundBehind(el, nw, scheme, parseColor('#0A0E1A')!);
      const ink = textColor(el, nw, scheme);
      expect(ink, el.textContent ?? '').not.toBeNull();
      const fg = over(ink!.color, bg);
      expect(contrast(fg, bg), `${el.textContent}: ${hex(fg)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
    }
    return texts.map((el) => el.textContent);
  }

  it('the wait, its two actions, the no and the yes are readable', async () => {
    await open('with 00783');
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json({ manual_enabled: true, eligible: true, reason: 'eligible',
      request_id: server.row.gps_override_request_id, target: 'destination', answer: 'pending', rejection_id: null, ride_version: server.row.version, ride_status: 'in_progress', remaining_s: 0 }));
    await press(getButton(text('action_arrived_destination')));
    expect(await readable()).toEqual(expect.arrayContaining([text('arrival_manual_action'), text('call_passenger')]));
    // With the action at hand the reason makes room for it.
    expect(panelText()).not.toContain(text('arrival_waiting_reason'));
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => server.eligibility());
    await advance(5_000);
    expect(await readable()).toContain(text('arrival_waiting_reason'));
    server.no();
    await poll();
    expect(await readable()).toEqual(expect.arrayContaining([text('arrival_rejected_destination'), text('arrival_rejected_help')]));
    server.yes();
    await poll();
    expect(await readable()).toEqual(expect.arrayContaining([text('rider_confirmed_arrival_title'), text('rider_confirmed_arrival_sub_destination')]));
  });
});

// ---------------------------------------------------------------------------------------------
describe('for a screen reader and in the three languages', () => {
  it('announces the state of the wait, not the numbers that change with every metre and second', async () => {
    await open('with 00783');
    backend.onPath('/rest/v1/rpc/get_destination_arrival_eligibility', () => json({ manual_enabled: true, eligible: false, reason: 'too_soon',
      request_id: server.row.gps_override_request_id, target: 'destination', answer: 'pending', rejection_id: null, ride_version: server.row.version, ride_status: 'in_progress', remaining_s: 40 }));
    await arrive();
    await advance(5_000);
    expect(panelText()).toMatch(/\d+ s\b/);
    const live = () => [...panel()!.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent).join(' ');
    expect(live()).toBe(text('arrival_waiting_reason'));
    expect(panel()!.getAttribute('aria-live')).toBeNull();
    server.yes();
    await poll();
    expect(live()).toContain(text('rider_confirmed_arrival_title'));
  });

  it.each(['en', 'pt'] as const)('in %s nothing of the wait, the no or the yes is left in Spanish', async (lng) => {
    const keys = ['arrival_waiting_no_distance', 'arrival_waiting_reason', 'arrival_asked', 'arrival_rejected_destination', 'arrival_rejected_help',
      'rider_confirmed_arrival_title', 'rider_confirmed_arrival_sub_destination', 'call_passenger'];
    const inLanguage = (key: string) => String(i18n.t(`trip.${key}`, { ...D, lng }));
    await act(async () => { await i18n.changeLanguage(lng); });
    await open('with 00783');
    await arrive(inLanguage('action_arrived_destination'));
    let said = panelText();
    server.no();
    await poll();
    said += panelText();
    await arrive(inLanguage('action_arrived_destination'));
    server.yes();
    await poll();
    said += panelText() + toasts().map((o) => `${o.text1}${o.text2 ?? ''}`).join('');
    for (const key of keys) {
      expect(inLanguage(key)).not.toBe(text(key));
      expect(said).toContain(inLanguage(key));
      expect(said).not.toContain(text(key));
    }
  });
});

// The step button is the only one of its kind: the manual action and the call have other names.
it('keeps one «Llegué al destino» on the sheet', async () => {
  await open('with 00783');
  await arrive();
  expect(queryAllButtons(text('action_arrived_destination'))).toHaveLength(1);
});

it.each(['accepted', 'driver_en_route', 'arrived_at_pickup', 'arrived_at_destination'] as const)('%s: the step button reads at 4.5:1 or more on its own color', async (status) => {
  await open('today', { status, pickup_at: null } as Partial<Ride>, westOf(PICKUP, 60));
  const button = stepButton();
  const fill = toHex(window.getComputedStyle(button).backgroundColor);
  if (status === 'accepted') expect(fill.toUpperCase()).toBe(midnightEmber.accent[500]);
  const label = Array.from(button.querySelectorAll('*')).find((el) => el.children.length === 0 && el.textContent)!;
  expect(contrastOf(toHex(window.getComputedStyle(label).color), fill)).toBeGreaterThanOrEqual(4.5);
});
