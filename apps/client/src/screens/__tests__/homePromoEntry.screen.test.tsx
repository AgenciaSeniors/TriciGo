import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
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

describe('B3: the check of the paused booking does not answer for the Moto that replaces it', { timeout: 60_000 }, () => {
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
