// ============================================================
// The notices of a trip without signal can be read (TG-113).
//
// #1539 added them as a plain <Text>: near black on the navy trip sheet, 1.02:1 measured on a
// phone. The driver tapped «Llegué» with no signal and nothing told him the step was saved.
// On Home they were painted loose over the header and the status bar, and the header pill grew
// past the edge of a 360 dp screen.
//
// jsdom does not apply NativeWind's classes, so a <Text> with no inline colour computes as black
// here: what the phone paints for the default (neutral-950), give or take a shade.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import type { Ride } from '@tricigo/types';
import { cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';
import { advance, flush, getButton, isDisabled, press, queryAllByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import {
  allClasses, backgroundBehind, classesOf, compileNativewind, contrast, hex, over, paints, parseColor, type Rgba,
} from './support/nativewindColors';

const network = vi.hoisted(() => ({ listeners: new Set<(state: { isConnected: boolean; isInternetReachable: boolean }) => void>() }));
const look = vi.hoisted(() => ({ scheme: 'light' as 'light' | 'dark' }));
vi.mock('react-native', async (original) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await original<Record<string, unknown>>()),
  useColorScheme: () => look.scheme,
}));
vi.mock('@react-native-community/netinfo', () => ({ default: {
  configure: vi.fn(), refresh: vi.fn(async () => ({})), addEventListener: vi.fn((fn) => { network.listeners.add(fn); return () => network.listeners.delete(fn); }), fetch: vi.fn(async () => ({ isConnected: true })),
} }));
vi.mock('react-native-reanimated', () => ({ runOnJS: (fn: unknown) => fn, useSharedValue: (value: unknown) => ({ value }), useAnimatedReaction: vi.fn() }));
vi.mock('expo-speech', () => ({ speak: vi.fn(), stop: vi.fn(async () => {}), getAvailableVoicesAsync: vi.fn(async () => []) }));
vi.mock('@/lib/offerLaunch', () => ({ attemptOfferLaunch: vi.fn() }));
vi.mock('@/services/locationBackgroundTask', () => ({
  startBgLocationTracking: vi.fn(async () => {}), demoteBgLocationToOnline: vi.fn(async () => {}), stopBgLocationTracking: vi.fn(async () => {}),
}));
vi.mock('@/hooks/useRiderLocation', () => ({ useRiderLocation: () => null }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('../../../modules/driver-overlay', () => ({ isDriverOverlayAvailable: false, DriverOverlay: {} }));
vi.mock('@/hooks/useOverlayBubble', () => ({ useOverlayBubble: () => undefined }));
vi.mock('@/lib/overlayPrompt', () => ({ maybePromptOverlay: vi.fn() }));
vi.mock('@tricigo/utils', async (original) => ({ ...await original<typeof import('@tricigo/utils')>(), fetchNavigationRoute: vi.fn(async () => null) }));
vi.mock('@tricigo/api', async (original) => {
  const actual = await original<typeof import('@tricigo/api')>();
  return { ...actual, rideService: { ...actual.rideService,
    subscribeToRide: vi.fn(() => ({ unsubscribe: vi.fn() })), subscribeToNewRides: vi.fn(() => ({ unsubscribe: vi.fn() })),
    subscribeToWaypoints: vi.fn(() => ({ unsubscribe: vi.fn() })) } };
});

import { buttonDisabledColors } from '@tricigo/ui/Button';
import { DriverTripView } from '@/components/DriverTripView';
import { IncomingRideCard } from '@/components/IncomingRideCard';
import { TripActionFeedback } from '@/components/trip/TripActionFeedback';
import { __forgetPendingRideCloses } from '@/services/pendingRideClose';
import { __resetPendingTripStep } from '@/services/pendingTripStep';
import { __resetStatusTransitionBuffer } from '@/services/statusTransitionBuffer';
import { __resetVersionedRpcs } from '@tricigo/api/services/driver';
import { useDriverRideStore } from '@/stores/ride.store';
import { useDriverStore } from '@/stores/driver.store';
import { useAuthStore } from '@/stores/auth.store';
import { useLocationStore } from '@/stores/location.store';
import HomeScreen from '../../../app/(tabs)/index';

const D = { ns: 'driver' };
const DRIVER = '22222222-2222-4222-8222-222222222222';
const USER = '11111111-1111-4111-8111-111111111111';
const RIDE = '33333333-3333-4333-8333-333333333333';
const NO_SIGNAL = tr('common.connection_required', D);
const PENDING_STEP = tr('trip.pending_step', D);
const PENDING_CLOSE = tr('trip.close_pending', D);

const row = (status: Ride['status'], extra: Partial<Ride> = {}): Ride => ({
  id: RIDE, driver_id: DRIVER, customer_id: '44444444-4444-4444-8444-444444444444', status, version: 1,
  service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
  pickup_address: 'El Capitolio', dropoff_address: 'Hotel Nacional',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
  estimated_distance_m: 2500, estimated_duration_s: 600, estimated_fare_cup: 2600,
  accepted_at: new Date().toISOString(), created_at: new Date().toISOString(), ...extra,
} as Ride);

const signal = (up: boolean) => act(async () => { for (const fn of network.listeners) fn({ isConnected: true, isInternetReachable: up }); });
const settle = async () => { for (let i = 0; i < 8; i++) await flush(); };

/** The colour behind an element: every background above it, painted over `base`. */
function behind(el: Element, base: string): Rgba {
  const layers: Rgba[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    const color = parseColor(getComputedStyle(node).backgroundColor || 'transparent');
    if (color && color.a > 0) layers.push(color);
    if (color?.a === 1) break;
  }
  return layers.reverse().reduce((below, layer) => over(layer, below), parseColor(base)!);
}

/** Every line on screen with exactly this text reaches 4.5:1. */
function expectReadable(text: string, base: string) {
  const lines = [...document.querySelectorAll('*')].filter((el) => !el.children.length && el.textContent === text);
  expect(lines.length, `"${text}" is on the screen`).toBeGreaterThan(0);
  for (const line of lines) {
    const ink = parseColor(getComputedStyle(line).color || 'black')!;
    expect(contrast(ink, behind(line, base)), `"${text}"`).toBeGreaterThanOrEqual(4.5);
  }
}
const timesOnScreen = (text: string) => screenText().split(text).length - 1;

function backendFor(trip: Ride | null, close?: () => Response | Promise<Response>) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/calculate_ride_distance', () => json({ distance_m: 2500, point_count: 10 }));
  if (trip) backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip]));
  for (const name of ['complete_ride_and_pay_versioned', 'complete_ride_and_pay']) {
    backend.onPath(`/rest/v1/rpc/${name}`, close ?? (() => { throw new TypeError('Network request failed'); }));
  }
  return backend;
}

beforeEach(async () => {
  look.scheme = 'light';
  __forgetPendingRideCloses();
  await signal(true);
  vi.useFakeTimers();
  await __resetPendingTripStep();
  __resetStatusTransitionBuffer();
  __resetVersionedRpcs();
  useDriverRideStore.setState(useDriverRideStore.getInitialState());
  useDriverStore.setState({ profile: { id: DRIVER, user_id: USER, status: 'approved', is_online: true } as never, isOnline: true, isProfileLoaded: true });
  useAuthStore.setState({ user: { id: USER, full_name: 'QA Driver', role: 'driver' } as never, isInitialized: true });
  useLocationStore.setState({ latitude: 23.1352, longitude: -82.3597, heading: null });
});

describe('the trip sheet says what the missing signal means, in a colour that can be read', () => {
  const SHEET = midnightEmber.map.bg.canvas;

  it('no signal at the destination: the notice and the reason under the button', async () => {
    const trip = row('arrived_at_destination');
    await backendFor(trip).signIn({ id: USER });
    useDriverRideStore.getState().setActiveTrip(trip);
    await renderScreen(DriverTripView);
    await signal(false);
    expectReadable(NO_SIGNAL, SHEET);
  });

  it('a step tapped without signal: «Paso pendiente» is read, and nothing says the driver cannot go on', async () => {
    const trip = row('accepted');
    const backend = backendFor(trip);
    await backend.signIn({ id: USER });
    for (const name of ['update_ride_status_versioned', 'update_ride_status_v2']) {
      backend.onPath(`/rest/v1/rpc/${name}`, () => { throw new TypeError('Network request failed'); });
    }
    useDriverRideStore.getState().setActiveTrip(trip);
    await renderScreen(DriverTripView);
    await signal(false);
    await press(getButton(tr('trip.action_en_route', D)));
    await advance(25_000);
    expectReadable(PENDING_STEP, SHEET);
    expect(screenText()).not.toContain(NO_SIGNAL);
  });

  it('a charge with no answer: «Cobrando…» first, then the pending close', async () => {
    const trip = row('arrived_at_destination');
    const backend = backendFor(trip, () => new Promise<Response>(() => {}));
    await backend.signIn({ id: USER });
    useDriverRideStore.getState().setActiveTrip(trip);
    useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
    await renderScreen(DriverTripView);
    await press(getButton('Finalizar viaje'));
    expect(screenText()).toContain(tr('trip.charging', D));
    const button = getButton(tr('trip.charging', D));
    expect(isDisabled(button)).toBe(true);
    const line = [...button.querySelectorAll('*')].find((el) => !el.children.length && el.textContent === tr('trip.charging', D))!;
    const nw = await compileNativewind(allClasses(document.body));
    const sheet = parseColor(SHEET)!;
    const bg = backgroundBehind(line, nw, 'light', sheet);
    const ink = paints(line, 'color', nw, 'light')!.color;
    // Group opacity fades both the text and the fill into the navy sheet.
    let opacity = 1;
    for (let el: Element | null = line; el; el = el.parentElement) {
      const inline = (el as HTMLElement).style.opacity;
      opacity *= inline ? Number(inline) : nw.opacity(classesOf(el), 'light');
    }
    const face = over({ ...bg, a: opacity }, sheet);
    const fg = over({ ...over(ink, bg), a: opacity }, sheet);
    expect(contrast(fg, face), `${hex(fg)} on ${hex(face)}, opacity ${opacity}`).toBeGreaterThanOrEqual(4.5);
    await advance(34_000);
    expectReadable(PENDING_CLOSE, SHEET);
  });

  it('«¿Terminaste el viaje?» without signal gives its reason once, readable', async () => {
    const trip = row('arrived_at_pickup');
    await backendFor(trip).signIn({ id: USER });
    useDriverRideStore.getState().setActiveTrip(trip);
    useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
    await renderScreen(DriverTripView);
    await signal(false);
    await press(getButton('Ya terminé el viaje'));
    expectReadable(NO_SIGNAL, midnightEmber.map.bg.elevated);
  });
});

describe('the offer card says why «Aceptar viaje» is off', () => {
  it('no signal, and an offer that came again', async () => {
    await backendFor(null).signIn({ id: USER });
    const offer = row('searching', { driver_id: null, offer_expires_at: new Date(Date.now() + 60_000).toISOString() } as Partial<Ride>);
    useDriverRideStore.setState({ offerNotices: { [`${DRIVER}|${RIDE}|other-window`]: { message: 'No pudimos confirmar que aceptaste esta oferta.', verified: false, at: Date.now() } } as never });
    await renderScreen(() => <IncomingRideCard ride={offer as never} onAccept={vi.fn()} onReject={vi.fn()} onExpire={vi.fn()} driverCustomRateCup={null} serviceConfig={null} />);
    await signal(false);
    expectReadable(NO_SIGNAL, midnightEmber.map.bg.elevated);
    expectReadable(tr('home.offer_renewed', D), midnightEmber.map.bg.elevated);
  });

  it('and it looks off: grey without signal, orange again when it comes back (TG-113)', async () => {
    await backendFor(null).signIn({ id: USER });
    const offer = row('searching', { driver_id: null, offer_expires_at: new Date(Date.now() + 60_000).toISOString() } as Partial<Ride>);
    await renderScreen(() => <IncomingRideCard ride={offer as never} onAccept={vi.fn()} onReject={vi.fn()} onExpire={vi.fn()} driverCustomRateCup={null} serviceConfig={null} />);
    const accept = () => getButton(tr('home.accept', D));
    const fill = () => hex(parseColor(getComputedStyle(accept()).backgroundColor)!).toLowerCase();
    expect(fill()).toBe(midnightEmber.accent[500].toLowerCase());
    await signal(false);
    const { dark } = buttonDisabledColors;
    expect(accept().getAttribute('aria-disabled')).toBe('true');
    expect(fill()).toBe(dark.fill.toLowerCase());
    expect(getComputedStyle(accept()).boxShadow).toBe('');
    expectReadable(tr('home.accept_full', D), dark.fill);
    await signal(true);
    expect(fill()).toBe(midnightEmber.accent[500].toLowerCase());
    expect(accept().getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe.each(['light', 'dark'] as const)('Home, %s theme: the notices are in the sheet, not over the header', (scheme) => {
  const paper = (scheme === 'dark' ? cubanDark : cubanLight).bg.paper;
  const inSheet = (el: Element) => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      const bg = getComputedStyle(node).backgroundColor;
      const color = bg ? parseColor(bg) : null;
      if (color && color.a === 1 && JSON.stringify(color) === JSON.stringify(parseColor(paper))) return true;
    }
    return false;
  };
  beforeEach(() => { look.scheme = scheme; });

  /** A close left without an answer by a trip that is no longer on the screen. */
  async function homeWithPendingClose() {
    const trip = row('arrived_at_destination');
    await backendFor(trip).signIn({ id: USER });
    useDriverRideStore.getState().setActiveTrip(trip);
    useLocationStore.setState({ latitude: 23.1436, longitude: -82.3815 });
    const tripView = await renderScreen(DriverTripView);
    await press(getButton('Finalizar viaje'));
    await settle();
    await tripView.unmount();
    await act(async () => { useDriverRideStore.setState({ activeTrip: null }); });
    await renderScreen(HomeScreen);
    await settle();
  }

  it('a pending close: its line, «Consultar estado» and support are inside the sheet', async () => {
    await homeWithPendingClose();
    const line = tr('trip.close_pending_ride', { ...D, code: RIDE.slice(0, 8), status: PENDING_CLOSE });
    expectReadable(line, paper);
    for (const el of [...queryAllByText(line), getButton(tr('trip.check_close', D)), getButton(tr('trip.finish_write_support', D))]) {
      expect(inSheet(el), el.textContent ?? '').toBe(true);
    }
    await signal(false);
    expectReadable(NO_SIGNAL, paper);
    for (const el of queryAllByText(NO_SIGNAL)) expect(inSheet(el)).toBe(true);
  });

  it('no signal and nothing pending: Home does not ask for a connection to go on', async () => {
    await backendFor(null).signIn({ id: USER });
    await renderScreen(HomeScreen);
    await signal(false);
    expect(screenText()).not.toContain(NO_SIGNAL);
    expectReadable(tr('home.reconnecting', D), paper);
  });

  it('the break status can be read on its warning tint', async () => {
    await backendFor(null).signIn({ id: USER });
    await renderScreen(HomeScreen);
    await press(getButton(tr('home.pause', D)));
    expectReadable(tr('home.break_status', D), paper);
  });

  it('off shift without signal, the reason «Conectarme» is off shows once and can be read', async () => {
    await backendFor(null).signIn({ id: USER });
    useDriverStore.setState({ isOnline: false });
    await renderScreen(HomeScreen);
    await signal(false);
    expect(timesOnScreen(NO_SIGNAL)).toBe(1);
    expectReadable(NO_SIGNAL, paper);
  });

  it('an offer that could not be accepted: the reason is in the sheet', async () => {
    await backendFor(null).signIn({ id: USER });
    const message = tr('common.ride_already_accepted', D);
    useDriverRideStore.setState({ offerFailure: { driverId: DRIVER, message } });
    await renderScreen(HomeScreen);
    expectReadable(message, paper);
    for (const el of queryAllByText(message)) expect(inSheet(el)).toBe(true);
  });
});

describe('the header pill without signal', () => {
  it.each(['ios', 'android'] as const)('announces connection changes once on iOS, with no initial announcement (%s)', async (os) => {
    const previousOS = Platform.OS;
    const announce = vi.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    try {
      (Platform as { OS: string }).OS = os;
      await backendFor(null).signIn({ id: USER });
      await signal(false);
      await renderScreen(HomeScreen);
      expect(announce).not.toHaveBeenCalled();
      await signal(true);
      await signal(true);
      if (os === 'ios') {
        expect(announce).toHaveBeenCalledExactlyOnceWith('En l\u00ednea');
        await act(async () => { useDriverStore.setState({ isOnline: false }); });
        expect(announce).toHaveBeenLastCalledWith(tr('home.offline', D));
        await act(async () => { useDriverStore.setState({ isOnline: true }); });
        await signal(false);
        expect(announce).toHaveBeenLastCalledWith(tr('home.reconnecting', D));
        expect(announce).toHaveBeenCalledTimes(4);
      } else {
        expect(announce).not.toHaveBeenCalled();
      }
    } finally {
      (Platform as { OS: string }).OS = previousOS;
      announce.mockRestore();
    }
  });

  it.each([true, false])('keeps its accessible name and replaces its native view across signal changes (online: %s)', async (online) => {
    await backendFor(null).signIn({ id: USER });
    await renderScreen(HomeScreen);
    const name = tr('home.online', D);
    const initial = document.querySelector(`[aria-label="${name}"]`);
    expect(initial).not.toBeNull();
    expect(initial!.getAttribute('aria-live')).toBe('polite');
    expect(initial!.textContent).toContain(name);
    await signal(false);
    const reconnecting = [...document.querySelectorAll(`[aria-label="${tr('home.reconnecting', D)}"]`)].find((el) => !el.textContent?.includes(tr('home.reconnecting', D)))!;
    expect(reconnecting).toBeDefined();
    expect(reconnecting.getAttribute('aria-live')).toBe('polite');
    expect(initial!.isConnected).toBe(false);
    await act(async () => { useDriverStore.setState({ isOnline: online }); });
    await signal(true);
    const restoredName = tr(online ? 'home.online' : 'home.offline', D);
    const restored = document.querySelector(`[aria-label="${restoredName}"]`);
    expect(restored).not.toBeNull();
    expect(restored!.getAttribute('aria-live')).toBe('polite');
    expect(restored!.textContent).toContain(restoredName);
    expect(reconnecting.isConnected).toBe(false);
    expect(restored).not.toBe(initial);
  });

  it('is an icon: the text did not fit next to the logo, the language and the bell at 360 dp', async () => {
    await backendFor(null).signIn({ id: USER });
    await renderScreen(HomeScreen);
    const label = tr('home.reconnecting', D);
    await signal(false);
    // Once, in the sheet's status pill; the header keeps the words for a screen reader.
    expect(timesOnScreen(label)).toBe(1);
    const header = [...document.querySelectorAll(`[aria-label="${label}"]`)].filter((el) => !el.textContent?.includes(label));
    expect(header).toHaveLength(1);
    await signal(true);
    expect(screenText()).toContain(tr('home.online', D));
  });
});

describe('spacing', () => {
  it('draws nothing at all when there is nothing to say', async () => {
    await backendFor(null).signIn({ id: USER });
    const view = await renderScreen(() => <TripActionFeedback />);
    expect(view.container.textContent).toBe('');
    expect(view.container.querySelectorAll('div div div')).toHaveLength(0);
  });
});
