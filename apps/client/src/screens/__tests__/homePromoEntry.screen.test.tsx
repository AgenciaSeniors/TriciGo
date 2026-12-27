import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import Toast from 'react-native-toast-message';
import { getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useRideActions } from '@/hooks/useRide';
import { startGuestRideWatcher } from '@/hooks/rideWatcher';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import HomeScreen from '../../../app/(tabs)/index';
import PromoDeepLinkScreen from '../../../app/promo/[code]';
import { setSearchParams } from '@tricigo/screen-test/expo-router';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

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

const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const LAST_SERVICE = `@tricigo/last_service:${RIDER.id}`;

// Flat prices: the fare is the minimum, so each vehicle has its own number.
const MIN_FARE: Record<string, number> = {
  triciclo_basico: 1250,
  moto_standard: 580,
  auto_standard: 1450,
  auto_confort: 1885,
  mensajeria: 700,
};

const PLACES = [
  { id: 1, name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1375, longitude: -82.3964 },
];

let backend: FakeSupabase;
/** Vehicles whose pricing config the server fails to read. */
let failing: Set<string>;
/** Vehicles whose pricing config the server has not answered yet. */
let held: Map<string, Promise<void>>;
/** platform_config.shared_ride_discount_per_seat_pct, or 'fail' for a read that fails. */
let sharePct: number | 'fail';

function hold(slug: string): () => Promise<void> {
  let release!: () => void;
  held.set(slug, new Promise<void>((resolve) => { release = resolve; }));
  return async () => {
    held.delete(slug);
    await act(async () => { release(); });
  };
}

const requests = (path: string) => backend.requests.filter((r) => r.path.startsWith(path));

beforeEach(async () => {
  held = new Map();
  failing = new Set();
  sharePct = 7;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  // Nobody registered with a code that has a promotion: the server says so with an empty list.
  backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([]));
  // No partner place at the destination: the server says it.
  backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => json({ found: false }));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/search_pois_smart', (req) =>
    json(PLACES.filter((p) => JSON.stringify(req.body).includes(p.name))
      .map((p) => ({ ...p, display_name: p.name, category: 'landmark', tricigo_category: 'landmark', distance_m: null }))));
  backend.onPath('/rest/v1/service_type_configs', async (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    await held.get(slug);
    if (failing.has(slug)) return json({ code: 'XX000', message: 'boom' }, { status: 400 });
    const min = MIN_FARE[slug];
    return restRowsResponse(req, min
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min, max_passengers: slug === 'triciclo_basico' ? 4 : null }]
      : []);
  });
  backend.onPath('/rest/v1/platform_config', (req) => {
    if (!req.path.includes('shared_ride_discount_per_seat_pct')) return emptyRestResponse(req);
    if (sharePct === 'fail') return json({ code: 'XX000', message: 'boom' }, { status: 400 });
    return restRowsResponse(req, [{ value: sharePct }]);
  });
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => {
    const { p_code, p_fare_amount } = req.body as { p_code: string; p_fare_amount: number };
    return json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', code: p_code, type: 'percentage', discount_amount: Math.floor(p_fare_amount * 0.1) });
  });
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });
  backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
  // Every vehicle can take a small package.
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json(['moto', 'triciclo', 'auto', 'confort'].map((vehicle_type) => ({
      vehicle_type, max_weight_kg: 300, max_length_cm: 200, max_width_cm: 150, max_height_cm: 150,
      accepted_categories: ['comida', 'documentos', 'fragil', 'paquete_grande', 'paquete_pequeno'], available_count: 5,
    }))));

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false, trackingRideSlots: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Home → search → "Hotel Nacional": the booking sheet with the prices. */
async function chooseHotelNacional(opts: { render?: boolean } = {}) {
  if (opts.render !== false) await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
}

const card = (name: string) => getByText(name).closest('[role="button"]') as HTMLElement;
const shareSwitch = () => document.querySelector('[role="switch"][aria-label="Compartir viaje"]') as HTMLElement;
/** Another payment method prices the same trip again. */
const priceAgain = () => act(async () => { useRideStore.getState().setPaymentMethod('mixed'); });
const sleep = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const checks = () => requests('/rest/v1/rpc/validate_promo_code').length;

function deferredResponse() {
  let respond!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { respond = resolve; });
  return { pending, respond };
}

async function reopenBookingThroughMap() {
  await press(queryAllButtons('Ajustar en el mapa')[0]!);
  await press(await waitFor(() => getButton('Cerrar')));
  await waitFor(() => getByText('Código promocional'));
}

/** Exercise the action's guard even when the UI already disables its button. */
async function actionsFromNewMount() {
  let actions!: ReturnType<typeof useRideActions>;
  function Probe() {
    actions = useRideActions();
    return null;
  }
  await renderScreen(Probe);
  return actions;
}


// ============================================================
// TG-84, round c2: who put the code in the field, whether the sheet may check it by itself, and
// which booking an answer belongs to. Each case is a scenario of the cross-review (B1 to B4, R1).
// Only what the screen shows and what goes to the server is asserted, so every case also runs on
// the code before the fix.
// ============================================================

const HOME = (code: string) => ({
  id: `test-promo-${code}`, code, type: 'percentage_discount', discount_percent: 25, discount_fixed_cup: null,
  title_es: 'Promoción de prueba', body_es: null, image_url: null, valid_until: null,
});
const outage = () => json({ code: 'XX000', message: 'temporary outage' }, { status: 503 });
const rideInserts = () => requests('/rest/v1/rides').filter((req) => req.method === 'POST');
const historyRead = (req: { path: string }) => req.path.includes('status=in.');
const COMPLETED = {
  id: RIDE_ID, customer_id: RIDER.id, status: 'completed', pickup_address: 'Origen de prueba',
  dropoff_address: 'Museo de prueba', pickup_lat: 23.135, pickup_lng: -82.358, dropoff_lat: 23.1375, dropoff_lng: -82.3964,
};

async function showHomePromos(...codes: string[]) {
  backend.onPath('/rest/v1/rpc/get_active_promotions', () => json(codes.map(HOME)));
  await renderScreen(HomeScreen);
  for (const code of codes) await waitFor(() => getByText(code));
  await chooseHotelNacional({ render: false });
}

async function openPromoField() {
  if (!document.querySelector('input[placeholder="Ingresa un código"]')) await press(getByText('Código promocional'));
  return getField('Ingresa un código');
}

const settled = async () => {
  await waitFor(() => {
    expect(useRideStore.getState().pendingFares).toEqual([]);
    expect(useRideStore.getState().promoValidating).toBe(false);
  });
  await sleep(100);
};

describe('B1: an answer to a tap is not followed by a check nobody asked for', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it('accepted by itself, refused at the tap, then another vehicle: HOME10 and the message stay', async () => {
    await showHomePromos('HOME10');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    const field = await openPromoField();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({ valid: false, error: 'expired' }));
    await press(getButton('Aplicar'));
    await waitFor(() => expect(screenText()).toContain('Código expirado'));
    expect(checks()).toBe(2);
    await press(card('Auto'));
    await settled();
    expect(checks()).toBe(2);
    expect(field.value).toBe('HOME10');
    expect(screenText()).toContain('Código expirado');
    getButton('Solicitar viaje Auto · 1,450 CUP');
  });

  it('a 503 by itself, refused at the tap, then the map: HOME10 and the message stay', async () => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => (checks() === 1 ? outage() : json({ valid: false, error: 'expired' })));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await settled();
    await openPromoField();
    await press(getButton('Aplicar'));
    await waitFor(() => expect(screenText()).toContain('Código expirado'));
    expect(checks()).toBe(2);
    await reopenBookingThroughMap();
    await settled();
    expect(checks()).toBe(2);
    expect((await openPromoField()).value).toBe('HOME10');
    expect(screenText()).toContain('Código expirado');
  });
});

describe('B2: a link with the text of the home code is the rider\'s', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  async function linkDuringTheHomeCheck() {
    const check = deferredResponse();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => (checks() === 1 ? check.pending : json({ valid: false, error: 'expired' })));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    setSearchParams({ code: 'HOME10' });
    await renderScreen(PromoDeepLinkScreen);
    return check;
  }

  it('the home check that was on its way answers expired: the field keeps HOME10', async () => {
    const check = await linkDuringTheHomeCheck();
    await act(async () => { check.respond(json({ valid: false, error: 'expired' })); });
    await settled();
    expect((await openPromoField()).value).toBe('HOME10');
  });

  it('a sign-up promotion that arrives later does not take the place of the link', async () => {
    const check = await linkDuringTheHomeCheck();
    await act(async () => { check.respond(json({ valid: false, error: 'expired' })); });
    await settled();
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([{
      code: 'SIGN25', type: 'percentage', discount_percent: 25, discount_fixed_cup: null,
      first_ride_only: false, valid_until: null, signup_code: 'SIGN',
    }]));
    await reopenBookingThroughMap();
    await waitFor(() => expect(useRideStore.getState().signupPromo?.code).toBe('SIGN25'));
    await settled();
    expect((await openPromoField()).value).toBe('HOME10');
  });
});

/** The rider chose where the replaced ride starts: "Solicitar" has nothing to ask about it (TG-355). */
const noteChosenPickup = () => AsyncStorage.setItem('@tricigo/chosen_pickup_rides', JSON.stringify(['55555555-5555-4555-8555-555555555555']));

describe('B3: the check of the paused booking does not answer for the Moto that replaces it', { timeout: 60_000 }, () => {
  beforeEach(noteChosenPickup);
  const searchingMoto = {
    id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id,
    status: 'searching', driver_id: null, service_type: 'moto_deportiva',
    requester_rides_along: true, payment_method: 'cash', ride_mode: 'passenger',
    pickup_location: { latitude: 23.1357, longitude: -82.3666 }, pickup_address: 'Guest origin',
    dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Guest destination',
    created_at: new Date(Date.now() - 200_000).toISOString(), estimated_fare_cup: 380,
  } as unknown as Ride;

  it.each([
    ['accepted', () => json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', discount_amount: 145 })],
    ['refused', () => json({ valid: false, error: 'expired' })],
    ['a passing failure', outage],
  ] as const)('the Auto booking\'s answer is %s: the Moto stays at 580 CUP, without the code', async (_, answer) => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    const store = useRideStore.getState();
    store.setPickup('Paused origin', { latitude: 23.1426, longitude: -82.381 });
    store.setDropoff('Paused destination', { latitude: 23.1406, longitude: -82.421 });
    store.setServiceType('auto_standard');
    store.setFlowStep('selecting');
    const check = deferredResponse();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => (checks() === 1 ? check.pending : json({
      valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', discount_amount: 58,
    })));
    await renderScreen(HomeScreen);
    await waitFor(() => getButton('Solicitar viaje Auto · 1,450 CUP'));
    await typeInto(await openPromoField(), 'LINK10');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(checks()).toBe(1));

    await act(async () => {
      useRideStore.getState().setActiveRide(searchingMoto);
      useRideStore.getState().selectRide(searchingMoto.id);
    });
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    await typeInto(await openPromoField(), 'LINK10');
    await act(async () => { check.respond(answer()); });
    await settled();
    expect(checks()).toBe(1);
    await press(getButton('Solicitar viaje Moto · 580 CUP'));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(rideInserts()[0]?.body).toMatchObject({ estimated_fare_cup: 580 });
    expect((rideInserts()[0]?.body as { promo_code_id?: string | null }).promo_code_id ?? null).toBeNull();
  });
});

describe('B4: a resumed booking with the home code needs the history of now', { timeout: 60_000 }, () => {
  const searchingMoto = {
    id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id,
    status: 'searching', driver_id: null, service_type: 'moto_deportiva',
    requester_rides_along: true, payment_method: 'cash', ride_mode: 'passenger',
    pickup_location: { latitude: 23.1357, longitude: -82.3666 }, pickup_address: 'Guest origin',
    dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Guest destination',
    created_at: new Date(Date.now() - 200_000).toISOString(), estimated_fare_cup: 380,
  } as unknown as Ride;

  it.each([
    ['a completed ride', 'completed', 'Solicitar viaje Auto · 1,450 CUP', null],
    ['a read that fails', 'fail', 'Solicitar viaje Auto · 1,450 CUP', null],
    ['a read still on its way', 'pending', 'Solicitar viaje Auto · 1,450 CUP', null],
    ['no completed ride', 'empty', 'Solicitar viaje Auto · 1,305 CUP', '44444444-4444-4444-8444-444444444444'],
  ] as const)('the history read again says %s', async (_, history, request, promoId) => {
    backend.onPath('/rest/v1/rpc/get_active_promotions', () => json([HOME('HOLA20')]));
    const pending = deferredResponse();
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    const store = useRideStore.getState();
    store.setPickup('Paused origin', { latitude: 23.1426, longitude: -82.381 });
    store.setDropoff('Paused destination', { latitude: 23.1406, longitude: -82.421 });
    store.setServiceType('auto_standard');
    store.setGuestContact({ name: 'Mara Prueba', phone: '+5350000100' });
    store.setSignupPromo(null, true);
    (store as unknown as { setHomeHistory?: (u: string, p: string) => void }).setHomeHistory?.(RIDER.id, 'empty');
    store.prefillHomePromo('HOLA20');
    expect(useRideStore.getState().promoCode).toBe('HOLA20');
    store.setFlowStep('selecting');
    store.setActiveRide(searchingMoto);
    store.selectRide(searchingMoto.id);

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
      if (!historyRead(req)) return emptyRestResponse(req);
      if (history === 'completed') return restRowsResponse(req, [COMPLETED]);
      if (history === 'fail') return json({ code: 'XX000', message: 'boom' }, { status: 400 });
      if (history === 'pending') return pending.pending;
      return json([]);
    });
    try {
      await press(getButton(tr('close', { ns: 'common' })));
      await waitFor(() => getByText('HOLA20'));
      if (history === 'completed') await waitFor(() => getButton(/Volver a Museo de prueba/));
      await waitFor(() => expect(useRideStore.getState().prefetchedPickup?.address).toBe('23.13520, -82.35970'), 10_000);
      await sleep(100);
      await press(getButton(tr('guest_ride.resume', { ns: 'rider' })));
      await waitFor(() => getButton(request));
      await settled();
      expect(checks()).toBe(history === 'empty' ? 1 : 0);
      await press(getButton(request));
      await waitFor(() => expect(rideInserts()).toHaveLength(1));
      expect((rideInserts()[0]?.body as { promo_code_id?: string | null }).promo_code_id ?? null).toBe(promoId);
    } finally {
      await act(async () => { pending.respond(json([])); });
    }
  });
});

describe('R1: only a list proves that there is no completed ride', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each([
    ['null', () => json(null), 0, ''],
    ['an empty body', () => new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } }), 0, ''],
    ['[]', () => json([]), 1, 'HOME10'],
  ] as const)('a history answer of %s', async (_, answer, expectedChecks, expectedCode) => {
    backend.onPath('/rest/v1/rides', (req) => (historyRead(req) ? answer() : emptyRestResponse(req)));
    await showHomePromos('HOME10');
    await settled();
    expect(checks()).toBe(expectedChecks);
    expect((await openPromoField()).value).toBe(expectedCode);
  });
});

// ============================================================
// TG-84, round c3: the scenarios of the cross-review of the branch brought up to master.
// ============================================================

const PROMO_ID = '44444444-4444-4444-8444-444444444444';
const refused = (error = 'expired') => json({ valid: false, error });
const signupOffers = (code: string) => () => json([{
  code, type: 'percentage', discount_percent: 10, discount_fixed_cup: null,
  first_ride_only: false, valid_until: null, signup_code: 'SIGN',
}]);
const sentPromo = () => (rideInserts()[0]?.body as { promo_code_id?: string | null }).promo_code_id ?? null;
const historyIs = (proof: 'completed' | 'failed') => act(async () => { useRideStore.getState().setHomeHistory(RIDER.id, proof); });

describe('c3 B1: a completed ride read late does not break the Moto that replaces a booking', { timeout: 60_000 }, () => {
  beforeEach(noteChosenPickup);
  const searchingMoto = {
    id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id,
    status: 'searching', driver_id: null, service_type: 'moto_deportiva',
    requester_rides_along: true, payment_method: 'cash', ride_mode: 'passenger',
    pickup_location: { latitude: 23.1357, longitude: -82.3666 }, pickup_address: 'Guest origin',
    dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Guest destination',
    created_at: new Date(Date.now() - 200_000).toISOString(), estimated_fare_cup: 380,
  } as unknown as Ride;

  /** An Auto booking with the home's code, paused by the Moto that replaces the other ride. */
  async function replaceWithMoto() {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    const store = useRideStore.getState();
    store.setPickup('Paused origin', { latitude: 23.1426, longitude: -82.381 });
    store.setDropoff('Paused destination', { latitude: 23.1406, longitude: -82.421 });
    store.setServiceType('auto_standard');
    store.setSignupPromo(null, true);
    store.setHomeHistory(RIDER.id, 'empty');
    store.prefillHomePromo('HOLA20');
    store.setFlowStep('selecting');
    store.setActiveRide(searchingMoto);
    store.selectRide(searchingMoto.id);
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
  }

  it('while the Moto is being priced: its price stays', async () => {
    const release = hold('moto_standard');
    await replaceWithMoto();
    await waitFor(() => expect(useRideStore.getState().motoReplacement).not.toBeNull());
    await waitFor(() => expect(useRideStore.getState().pendingFares).toContain('moto_standard'));
    await historyIs('completed');
    await release();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
  });

  it('while the Moto is being requested: the paused booking comes back, without the code', async () => {
    await replaceWithMoto();
    const request = await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    const post = deferredResponse();
    backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST' ? post.pending : emptyRestResponse(req)));
    await press(request);
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    await historyIs('completed');
    await act(async () => {
      post.respond(json({ ...(rideInserts()[0]!.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 }));
    });
    await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(RIDE_ID));
    const { motoReplacement, draft, promoCode } = useRideStore.getState();
    expect(motoReplacement).toBeNull();
    expect(draft).toMatchObject({ serviceType: 'auto_standard', pickup: { address: 'Paused origin' }, dropoff: { address: 'Paused destination' } });
    expect(promoCode).toBe('');
  });
});

describe('c3 B2: the answer to a tap stays on screen while the home code is on hold', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each([
    ['the sign-up promotion cannot be read again', async () => {
      backend.onPath('/rest/v1/rpc/get_my_signup_promotion', outage);
      await reopenBookingThroughMap();
    }],
    ['the history cannot be read again', () => historyIs('failed')],
  ] as const)('%s: "Código expirado" and the full price', async (_, onHold) => {
    await showHomePromos('HOME10');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await openPromoField();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => refused());
    await press(getButton('Aplicar'));
    await waitFor(() => expect(screenText()).toContain('Código expirado'));
    await onHold();
    await settled();
    expect(screenText()).toContain('Código expirado');
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
    expect(checks()).toBe(2);
  });
});

describe('c3 B3: the home code becomes the sign-up code during its check', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each([
    ['refused', () => refused(), 'Código expirado', 'Solicitar viaje Triciclo · 1,250 CUP'],
    ['a passing failure', outage, null, 'Solicitar viaje Triciclo · 1,250 CUP'],
    ['accepted', () => json({ valid: true, promotion_id: PROMO_ID, discount_amount: 125 }), null, 'Solicitar viaje Triciclo · 1,125 CUP'],
  ] as const)('%s: checked once, and the field keeps it', async (_, answer, message, request) => {
    const check = deferredResponse();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => (checks() === 1 ? check.pending : answer()));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', signupOffers('HOME10'));
    await reopenBookingThroughMap();
    await waitFor(() => expect(useRideStore.getState().signupPromo?.code).toBe('HOME10'));
    await act(async () => { check.respond(answer()); });
    await settled();
    expect(checks()).toBe(1);
    expect((await openPromoField()).value).toBe('HOME10');
    if (message) expect(screenText()).toContain(message);
    getButton(request);
  });
});

const EMPTY_BODY = () => new Response('', { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('c3 B4: only a list says that there is no sign-up promotion', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each([
    ['null', () => json(null), ''],
    ['an empty body', EMPTY_BODY, ''],
    ['[]', () => json([]), 'HOME10'],
    ['the function missing', () => json({ code: 'PGRST202', message: 'Could not find the function' }, { status: 404 }), 'HOME10'],
  ] as const)('an answer of %s', async (_, answer, expected) => {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', answer);
    await showHomePromos('HOME10');
    await settled();
    expect((await openPromoField()).value).toBe(expected);
    expect(checks()).toBe(expected ? 1 : 0);
  });
});

describe('c3 B5: only a refusal of the code takes the home code out', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each([
    ['null', () => json(null)],
    ['an empty body', EMPTY_BODY],
    ['{}', () => json({})],
    ['[]', () => json([])],
    ['a refusal without its reason', () => json({ valid: false })],
    ['unauthenticated', () => refused('unauthenticated')],
    ['forbidden', () => refused('forbidden')],
    ['a reason that is not one of the code', () => refused('internal_error')],
    ['a reason that is an object', () => json({ valid: false, error: { code: 'expired' } })],
    ['valid as a text, with a discount', () => json({ valid: 'false', promotion_id: PROMO_ID, discount_amount: 125 })],
    ['a helper of the server missing', () => json({ code: '42883', message: 'function public._reward_claim_status(uuid, text) does not exist' }, { status: 404 })],
    ['503', outage],
  ] as const)('%s: the code stays, with no discount or message, and waits for "Aplicar"', async (_, answer) => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => (checks() === 1 ? answer() : json({ valid: true, promotion_id: PROMO_ID, discount_amount: 145 })));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await settled();
    expect((await openPromoField()).value).toBe('HOME10');
    expect(screenText()).not.toMatch(/Código inválido|Error al validar código/);
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
    await press(card('Auto'));
    await settled();
    expect(checks()).toBe(1);
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Solicitar viaje Auto · 1,305 CUP'));
    expect(checks()).toBe(2);
  });

  it.each(['expired', 'invalid', 'max_uses', 'already_used', 'first_ride_only', 'phone_required'] as const)('%s: the code goes, without a word', async (error) => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => refused(error));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await settled();
    expect((await openPromoField()).value).toBe('');
    expect(checks()).toBe(1);
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
  });
});

describe('c4 R1: the refusal of a sign-up code survives a visit to the deliveries', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it('it is not said on the delivery, and it is again on the ride, with no new check', async () => {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([{
      code: 'SIGN10', type: 'percentage', discount_percent: 10, discount_fixed_cup: null,
      first_ride_only: false, valid_until: null, signup_code: 'VIGO',
    }]));
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({ valid: false, error: 'expired' }));
    await openPromoField();
    await press(getButton('Aplicar'));
    await waitFor(() => getByText('Código expirado'));
    expect(checks()).toBe(2);
    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    expect(screenText()).not.toContain('Código expirado');
    await press(card('Triciclo'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    getByText('Código expirado');
    expect(useRideStore.getState().promoCode).toBe('SIGN10');
    expect(checks()).toBe(2);
  });
});

describe('c4 B1: a ride is asked for as it was on screen', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  /** Tap «Solicitar viaje» and hold what createRide waits for before it writes. */
  async function tapAndHold() {
    await showHomePromos('HOME10');
    const button = await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/auth/v1/user', async () => { await gate; return json({ id: RIDER.id, aud: 'authenticated', role: 'authenticated' }); });
    await press(button);
    return async () => { await act(async () => { release(); }); await settled(); };
  }
  const AGAIN = 'Cambiaste el viaje. Revisa y confirma de nuevo.';

  it('sends it when nothing changed', async () => {
    await (await tapAndHold())();
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(PROMO_ID);
  });

  it('a booking closed meanwhile sends nothing, and says nothing', async () => {
    const go = await tapAndHold();
    await press(queryAllButtons('Cerrar')[0]!);
    await go();
    expect(rideInserts()).toHaveLength(0);
    expect(useRideStore.getState().flowStep).toBe('idle');
    expect(useRideStore.getState().error).toBeNull();
  });

  it.each([
    ['the code is removed', () => useRideStore.getState().setPromoCode('')],
    ['another vehicle is chosen', () => useRideStore.getState().setServiceType('auto_standard')],
    ['the payment changes', () => useRideStore.getState().setPaymentMethod('tricicoin')],
    // c5 R1: a delivery by moto and a ride by moto have the same vehicle.
    ['the ride becomes a delivery', () => useRideStore.getState().setServiceType('mensajeria')],
    ['the pickup note changes', () => useRideStore.setState((s) => ({ draft: { ...s.draft, pickup: { ...s.draft.pickup!, notes: 'Portón azul' } } }))],
  ])('%s meanwhile: nothing goes and the rider confirms again', async (_, change) => {
    const go = await tapAndHold();
    await act(async () => { change(); });
    await go();
    expect(rideInserts()).toHaveLength(0);
    expect(useRideStore.getState().error).toBe(AGAIN);
  });

  it('a ride by Moto becomes a delivery by Moto meanwhile: nothing goes and the rider confirms again', async () => {
    // Without a code: a delivery takes the home's one out, which is a change of its own.
    await AsyncStorage.setItem(LAST_SERVICE, 'moto_standard');
    await chooseHotelNacional();
    const button = await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/auth/v1/user', async () => { await gate; return json({ id: RIDER.id, aud: 'authenticated', role: 'authenticated' }); });
    await press(button);
    await act(async () => {
      useRideStore.getState().setServiceType('mensajeria');
      useRideStore.getState().setDeliveryField('deliveryVehicleType', 'moto' as never);
    });
    await act(async () => { release(); });
    await sleep(300);
    expect(rideInserts()).toHaveLength(0);
    expect(useRideStore.getState().error).toBe(AGAIN);
  });

  it('the ride becomes one for another person meanwhile: nothing goes and the rider confirms again', async () => {
    useRideStore.setState({ guestRidesEnabled: true });
    const go = await tapAndHold();
    await act(async () => { useRideStore.getState().setGuestContact({ name: 'Mara Prueba', phone: '+5350000100' }); });
    await go();
    expect(rideInserts()).toHaveLength(0);
    expect(useRideStore.getState().error).toBe(AGAIN);
  });
});

describe('c3 B6: one decision between the code and the partner place', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  const partnerGives = (discount_cup: number) => backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => json({
    found: true, place_id: '66666666-6666-4666-8666-666666666666', place_name: 'Paladar Prueba', discount_percent: 10, discount_cup,
  }));
  const text = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  // A tie is the code's: the server gives the place's only when it is larger (00559).
  it.each([
    ['larger', 150, 'Descuento (Paladar Prueba)-150 CUP', 'Descuento por ir a Paladar Prueba: −150 CUP', 'Solicitar viaje Triciclo · 1,100 CUP', null],
    ['equal', 125, 'Descuento (HOME10)-125 CUP', 'Código HOME10: −125 CUP', 'Solicitar viaje Triciclo · 1,125 CUP', PROMO_ID],
    ['smaller', 100, 'Descuento (HOME10)-125 CUP', 'Código HOME10: −125 CUP', 'Solicitar viaje Triciclo · 1,125 CUP', PROMO_ID],
  ] as const)('the place gives a %s discount than the home code', async (_, cup, line, footer, request, promoId) => {
    partnerGives(cup);
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await waitFor(() => getButton(request));
    await settled();
    expect(text('fare-line-discount')).toBe(line);
    expect(text('fare-promo-line')).toBe(footer);
    await press(getButton(request));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(promoId);
  });

  // Cycle 4: the price waits for the place's answer, so nothing can be asked for before it.
  const PARTNER = '/rest/v1/rpc/get_partner_discount_for_dropoff';
  it.each([
    ['larger', 150, 'Solicitar viaje Triciclo · 1,100 CUP', null],
    ['equal', 125, 'Solicitar viaje Triciclo · 1,125 CUP', PROMO_ID],
    ['smaller', 100, 'Solicitar viaje Triciclo · 1,125 CUP', PROMO_ID],
  ] as const)('the button waits for the place, which gives a %s discount', async (_, cup, request, promoId) => {
    const waiting: Array<(r: Response) => void> = [];
    backend.onPath(PARTNER, () => new Promise<Response>((resolve) => { waiting.push(resolve); }));
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    const button = await waitFor(() => getButton('Actualizando tarifa…'));
    expect(isDisabled(button)).toBe(true);
    await act(async () => { for (const answer of waiting.splice(0)) answer(json({ found: true, place_name: 'Paladar Prueba', discount_cup: cup })); });
    await press(await waitFor(() => getButton(request)));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(promoId);
  });

  // Codex, b6f181807, B1: without the place's answer the home's code went, and the server spends it even
  // when the place takes off more. Nobody asked for it, so it gives nothing and does not go.
  const FAILED_LINE = 'No pudimos comprobar el código HOME10. Toca «Aplicar» para intentarlo de nuevo.';
  it.each([
    ['no answer in five seconds', () => new Promise<Response>(() => {})],
    ['a read that failed', outage],
    // Codex, B1 of the third review: an answer with nothing in it is not a "no".
    ['a null', () => json(null)],
    ['an answer without a body', () => new Response('', { status: 200 })],
    ['an empty object', () => json({})],
    ['an empty list', () => json([])],
  ] as const)('%s from the place: the ride can be asked for, without the home code nor its price', async (_, answer) => {
    backend.onPath(PARTNER, answer);
    await showHomePromos('HOME10');
    const button = await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'), 8000);
    await settled();
    expect(text('fare-line-discount')).toBeNull();
    expect(text('fare-promo-line')).toBeNull();
    expect(text('promo-check-failed-line')).toBe(FAILED_LINE);
    await press(button);
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBeNull();
  });

  it('no answer from the place: a tap on "Aplicar" is the rider asking for the code, and it goes', async () => {
    backend.onPath(PARTNER, outage);
    await showHomePromos('HOME10');
    await waitFor(() => expect(text('promo-check-failed-line')).toBe(FAILED_LINE));
    await press(document.querySelector('[data-testid="promo-check-failed-line"]')!.closest('[role="button"]') as HTMLElement);
    await press(getButton('Aplicar'));
    const button = await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    expect(text('promo-check-failed-line')).toBeNull();
    await press(button);
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(PROMO_ID);
  });

  it('no answer from the place: a code the rider typed counts and goes', async () => {
    backend.onPath(PARTNER, outage);
    await chooseHotelNacional();
    await typeInto(await openPromoField(), 'AMIGO10');
    await press(getButton('Aplicar'));
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(PROMO_ID);
  });

  /** The tap, held where createRide asks who the rider is: the last wait before the ride is written. */
  async function tapAndHold(button: HTMLElement) {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/auth/v1/user', async () => { await gate; return json({ id: RIDER.id, aud: 'authenticated', role: 'authenticated' }); });
    await press(button);
    return async () => { await act(async () => { release(); }); await settled(); };
  }
  const place = (discount_cup: number) => json({ found: true, place_name: 'Paladar Prueba', discount_cup });
  const DISCOUNT_AGAIN = 'Cambió el descuento de este viaje. Revisa el precio y confirma de nuevo.';

  /** The same price in a new quote, as every 60 seconds: the place is asked again. */
  const renewQuote = () => act(async () => {
    const { allFareEstimates, setFare } = useRideStore.getState();
    setFare('triciclo_basico', { ...allFareEstimates!.triciclo_basico! });
  });

  // Codex, 0cdf9ebc7, B1: the place read before the tap is not the one of now.
  it.each([
    ['more', 150, null],
    ['the same', 125, PROMO_ID],
    ['nothing', 0, PROMO_ID],
  ] as const)('the code was going and the place now takes off %s: only a larger discount stops the ride', async (_, cup, promoId) => {
    partnerGives(100);
    // Paid with TriciCoin, the tap reads the balance first. Held there and not at the session, which
    // would hold the place's request too.
    let release!: () => void;
    let gate: Promise<void> = Promise.resolve();
    backend.onPath('/rest/v1/wallet_accounts', async (req) => { await gate; return restRowsResponse(req, [{ balance: 9000, held_balance: 0 }]); });
    await showHomePromos('HOME10');
    await act(async () => { useRideStore.getState().setPaymentMethod('tricicoin'); });
    await settled();
    const button = await waitFor(() => getButton(/^Solicitar viaje Triciclo · 1,125/));
    gate = new Promise<void>((resolve) => { release = resolve; });
    await press(button);
    backend.onPath(PARTNER, () => place(cup));
    await renewQuote();
    await sleep(100);
    expect(rideInserts()).toHaveLength(0);
    await act(async () => { release(); });
    await settled();
    if (cup > 125) {
      expect(rideInserts()).toHaveLength(0);
      expect(useRideStore.getState().error).toBe(DISCOUNT_AGAIN);
      // Confirmed again with the price of the place: the code stays unused.
      await sleep(1100); // the button ignores a second tap within a second
      await press(await waitFor(() => getButton(/^Solicitar viaje Triciclo · 1,100/)));
    }
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(promoId);
  });

  // The place gave up its five seconds, the rider tapped, and then it answered.
  it.each([
    ['more than the code: the ride goes as it was, without the code', 180, true],
    ['less: the code counts now, and the rider confirms the new price', 100, false],
  ] as const)('a late answer after the tap, %s', async (_, cup, goes) => {
    const waiting: Array<(r: Response) => void> = [];
    backend.onPath(PARTNER, () => new Promise<Response>((resolve) => { waiting.push(resolve); }));
    await showHomePromos('HOME10');
    const go = await tapAndHold(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'), 8000));
    await act(async () => { for (const answer of waiting.splice(0)) answer(place(cup)); });
    await go();
    if (goes) {
      await waitFor(() => expect(rideInserts()).toHaveLength(1));
      expect(sentPromo()).toBeNull();
      return;
    }
    expect(rideInserts()).toHaveLength(0);
    expect(useRideStore.getState().error).toBe(DISCOUNT_AGAIN);
    getButton('Solicitar viaje Triciclo · 1,125 CUP');
  });

  it('the price is renewed after the tap and the place is asked again: what it said at the tap still counts', async () => {
    partnerGives(150);
    await showHomePromos('HOME10');
    const go = await tapAndHold(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,100 CUP')));
    backend.onPath(PARTNER, () => new Promise<Response>(() => {}));
    await renewQuote();
    await go();
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBeNull();
  });

  it('a code the rider typed does not wait for the place', async () => {
    backend.onPath(PARTNER, () => new Promise<Response>(() => {}));
    await chooseHotelNacional();
    await typeInto(await openPromoField(), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
  });

  it('a home code that was not sent is not carried when the ride is canceled', async () => {
    partnerGives(150);
    await showHomePromos('HOME10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,100 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    const actions = await actionsFromNewMount();
    await act(async () => { await actions.cancelRide(); });
    expect(useRideStore.getState().promoEntry.origin).not.toBe('carried');
    expect(useRideStore.getState().promoCode).toBe('');
  });

  it('a code the rider typed goes with the ride anyway, and the footer says which discount counts', async () => {
    partnerGives(150);
    await chooseHotelNacional();
    await typeInto(await openPromoField(), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(text('fare-promo-line')).toBe('Descuento por ir a Paladar Prueba: −150 CUP'));
    await press(getButton('Solicitar viaje Triciclo · 1,100 CUP'));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(PROMO_ID);
  });
});

describe('c3 R1: an accepted "Aplicar" follows the price, a refused one does not', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  async function open(origin: 'home' | 'signup' | 'carried') {
    if (origin === 'signup') backend.onPath('/rest/v1/rpc/get_my_signup_promotion', signupOffers('CODE10'));
    if (origin === 'carried') useRideStore.getState().carryPromoCode('CODE10');
    if (origin === 'home') await showHomePromos('CODE10');
    else await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await openPromoField();
  }

  it.each(['home', 'signup', 'carried'] as const)('a %s code accepted at the tap: another vehicle and another payment keep the discount', async (origin) => {
    await open(origin);
    await press(getButton('Aplicar'));
    await waitFor(() => expect(checks()).toBe(2));
    await settled();
    await press(card('Auto'));
    await waitFor(() => getButton('Solicitar viaje Auto · 1,305 CUP'));
    expect(checks()).toBe(3);
    await priceAgain();
    await settled();
    await waitFor(() => getButton('Solicitar viaje Auto · 1,305 CUP'));
    expect(checks()).toBe(4);
  });

  it.each(['home', 'signup', 'carried'] as const)('a %s code refused at the tap: another vehicle and another payment ask nothing', async (origin) => {
    await open(origin);
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => refused());
    await press(getButton('Aplicar'));
    await waitFor(() => expect(screenText()).toContain('Código expirado'));
    await press(card('Auto'));
    await priceAgain();
    await settled();
    expect(checks()).toBe(2);
    expect(screenText()).toContain('Código expirado');
    getButton('Solicitar viaje Auto · 1,450 CUP');
  });

  it('a home code the rider applied and then refused for another vehicle: says so and stays', async () => {
    await open('home');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(checks()).toBe(2));
    await settled();
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => refused());
    await press(card('Auto'));
    await waitFor(() => expect(screenText()).toContain('Código expirado'));
    expect((await openPromoField()).value).toBe('CODE10');
    expect(checks()).toBe(3);
  });
});

// ============================================================
// TG-84, round c5: what changes by itself while a ride is on its way, and codes of other rides.
// ============================================================
describe('c5 B2: "Aplicar" while the ride is on its way', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });
  const AGAIN = 'Cambiaste el viaje. Revisa y confirma de nuevo.';

  /** The first check fails, so the ride is asked for at the full price with HOME10 in the field. */
  async function tapWithoutDiscount(held: 'balance' | 'session') {
    backend.onPath('/rest/v1/rpc/validate_promo_code', outage);
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await settled();
    if (held === 'balance') {
      await act(async () => { useRideStore.getState().setPaymentMethod('mixed'); });
      await settled();
    }
    const button = await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    if (held === 'balance') {
      backend.onPath('/rest/v1/wallet_accounts', async (req) => { await gate; return restRowsResponse(req, [{ balance: 9000, held_balance: 0 }]); });
    } else {
      backend.onPath('/auth/v1/user', async () => { await gate; return json({ id: RIDER.id, aud: 'authenticated', role: 'authenticated' }); });
    }
    await press(button);
    return async () => { await act(async () => { release(); }); await sleep(300); };
  }

  // The check needs the session too: held there, its answer cannot come first.
  it.each([['balance', 'answered'], ['balance', 'on its way'], ['session', 'on its way']] as const)(
    'held at the %s with the check %s: nothing goes without the discount on screen', async (held, check1) => {
      const answered = check1 === 'answered';
      const go = await tapWithoutDiscount(held);
      const check = deferredResponse();
      const accepted = () => json({ valid: true, promotion_id: PROMO_ID, discount_amount: 125 });
      backend.onPath('/rest/v1/rpc/validate_promo_code', () => (answered ? accepted() : check.pending));
      const actions = await actionsFromNewMount();
      await act(async () => { void actions.validatePromo(); });
      if (answered) await settled();
      await go();
      expect(rideInserts()).toHaveLength(0);
      expect(useRideStore.getState().error).toBe(AGAIN);
      await act(async () => { check.respond(accepted()); });
      await settled();
    });
});

describe('c5 B3: the first ride ends while another one is being booked', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });
  const OTHER_RIDE = {
    ...COMPLETED, id: '55555555-5555-4555-8555-555555555555', status: 'in_progress', driver_id: null, service_type: 'moto_standard',
    ride_mode: 'passenger', payment_method: 'cash', created_at: new Date().toISOString(), estimated_fare_cup: 580, version: 1,
  } as unknown as Ride;

  /** The watcher of the rider's rides reads that the other one ended. */
  async function otherRideEnds() {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
      return req.path.includes('id=eq.' + OTHER_RIDE.id) ? restRowsResponse(req, [{ ...OTHER_RIDE, status: 'completed', version: 2 }]) : emptyRestResponse(req);
    });
    let stop!: () => void;
    await act(async () => { stop = startGuestRideWatcher(RIDER.id); });
    await waitFor(() => expect(useRideStore.getState().pendingReviewsById[OTHER_RIDE.id]).toBeTruthy());
    await act(async () => { stop(); });
    await settled();
  }

  it('with the booking open: the home code goes, and a read from before does not bring it back', async () => {
    await showHomePromos('HOME10');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await act(async () => { useRideStore.getState().replaceActiveRides({ [OTHER_RIDE.id]: OTHER_RIDE }); });
    await otherRideEnds();
    expect(useRideStore.getState().promoCode).toBe('');
    await act(async () => { useRideStore.getState().setHomeHistory(RIDER.id, 'empty'); });
    expect(useRideStore.getState().homeHistory.proof).toBe('completed');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBeNull();
  });

  it('with the booking on hold: it comes back without the code', async () => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    await showHomePromos('HOME10');
    const searching = { ...OTHER_RIDE, id: '88888888-8888-4888-8888-888888888888', status: 'searching', service_type: 'moto_deportiva' } as unknown as Ride;
    await act(async () => {
      const s = useRideStore.getState();
      s.replaceActiveRides({ [searching.id]: searching, [OTHER_RIDE.id]: OTHER_RIDE });
      s.startMotoReplacement(searching);
    });
    expect(useRideStore.getState().motoReplacement?.pausedBooking?.promoCode).toBe('HOME10');
    await act(async () => { useRideStore.getState().queueRideReview({ ...OTHER_RIDE, status: 'completed', version: 2 } as unknown as Ride); });
    expect(useRideStore.getState().motoReplacement?.pausedBooking?.promoCode).toBe('');
  });

  it('a code the rider typed stays: the server decides about it', async () => {
    await chooseHotelNacional();
    await typeInto(await openPromoField(), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await act(async () => { useRideStore.getState().replaceActiveRides({ [OTHER_RIDE.id]: OTHER_RIDE }); });
    await otherRideEnds();
    expect(useRideStore.getState().promoCode).toBe('AMIGO10');
  });
});

describe('c5 B4: canceling another ride leaves the code of the booking as it is', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });
  const OTHER = {
    id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id, status: 'searching', driver_id: null, service_type: 'moto_standard',
    ride_mode: 'passenger', payment_method: 'cash', pickup_address: 'Origen', dropoff_address: 'Destino', promo_code_id: '99999999-9999-4999-8999-999999999999',
    pickup_location: { latitude: 23.1357, longitude: -82.3666 }, dropoff_location: { latitude: 23.1375, longitude: -82.3964 },
    created_at: new Date().toISOString(), estimated_fare_cup: 580,
  } as unknown as Ride;

  it.each([
    ['canceled', () => json({ success: true })],
    ['already closed', () => json({ success: false, error: 'ride_already_closed', status: 'canceled' })],
  ])('%s: HOME10 is still the home\'s, and loses to the partner place', async (_, answer) => {
    backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () => json({
      found: true, place_id: '66666666-6666-4666-8666-666666666666', place_name: 'Paladar Prueba', discount_percent: 10, discount_cup: 150,
    }));
    backend.onPath('/rest/v1/rpc/cancel_ride', answer);
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    await showHomePromos('HOME10');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,100 CUP'));
    const entry = useRideStore.getState().promoEntry;
    await act(async () => {
      const s = useRideStore.getState();
      s.replaceActiveRides({ [OTHER.id]: OTHER });
      s.selectRide(OTHER.id);
    });
    const actions = await actionsFromNewMount();
    await act(async () => { await actions.cancelRide(); });
    const after = useRideStore.getState();
    expect(requests('/rest/v1/rpc/cancel_ride')).toHaveLength(1);
    expect(after.activeRidesById).toEqual({});
    expect(after.promoCode).toBe('HOME10');
    expect(after.promoEntry).toEqual(entry);
  });
});

describe('c5 B5: a home code that takes nothing off is not spent', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });
  const nothingOff = () => json({ valid: true, promotion_id: PROMO_ID, discount_amount: 0 });

  it('the home code: the ride goes without it, and the code stays for another price', async () => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', nothingOff);
    await showHomePromos('HOME10');
    await waitFor(() => expect(checks()).toBe(1));
    await settled();
    expect(useRideStore.getState().promoCode).toBe('HOME10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBeNull();
  });

  it('a code the rider typed goes: it was asked for', async () => {
    backend.onPath('/rest/v1/rpc/validate_promo_code', nothingOff);
    await chooseHotelNacional();
    await typeInto(await openPromoField(), 'AMIGO10');
    await press(getButton('Aplicar'));
    await settled();
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(sentPromo()).toBe(PROMO_ID);
  });
});

describe('c5 R2 and R3: the home reads again, and reads anything', { timeout: 60_000 }, () => {
  it('back with a connection: what could not be read is read', async () => {
    const listeners = new Set<(s: { isConnected: boolean; isInternetReachable: boolean }) => void>();
    vi.mocked(NetInfo.addEventListener).mockImplementation(((l: never) => { listeners.add(l); return () => listeners.delete(l); }) as never);
    try {
      let online = false;
      backend.onPath('/rest/v1/rpc/get_active_promotions', () => (online ? json([HOME('HOME10')]) : outage()));
      backend.onPath('/rest/v1/rides', (req) => (req.method === 'POST' || online ? emptyRestResponse(req) : outage()));
      await renderScreen(HomeScreen);
      await waitFor(() => expect(useRideStore.getState().homeHistory.proof).toBe('failed'));
      await act(async () => { for (const l of listeners) l({ isConnected: false, isInternetReachable: false }); });
      online = true;
      await act(async () => { for (const l of listeners) l({ isConnected: true, isInternetReachable: true }); });
      await waitFor(() => getByText('HOME10'));
      await waitFor(() => expect(useRideStore.getState().homeHistory.proof).toBe('empty'));
    } finally {
      vi.mocked(NetInfo.addEventListener).mockImplementation(() => () => {});
    }
  });

  it('a first promotion whose code is not a text: the home works and fills in none', async () => {
    backend.onPath('/rest/v1/rpc/get_active_promotions', () => json([{ ...HOME('X'), code: 42 }]));
    await chooseHotelNacional();
    await settled();
    expect(useRideStore.getState().promoCode).toBe('');
    getButton(/^Solicitar viaje/);
  });
});
