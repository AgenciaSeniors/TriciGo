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
import { promoResultOf, useRideStore, type FirstBookingProof } from '@/stores/ride.store';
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
// TG-84, round c2: the promo field's transitions, origin by event. The expected values come from
// the rules, not from the code:
//   - only the home, the sign-up and a carried code are checked by the sheet without a tap;
//   - an automatic acceptance keeps that permission, so another price is checked again by itself;
//   - an answer to a tap, an automatic refusal and an automatic failure take it away;
//   - an automatic refusal of the home's code takes it out silently; any other refusal shows;
//   - a passing failure keeps the code, with no message for a check nobody tapped for;
//   - a link writes a new entry even with the same text (only the sign-up code's own rule checks it);
//   - the home's code counts only with a proved first booking; a completed ride takes it out.
// ============================================================

type Origin = 'home' | 'signup' | 'link' | 'carried' | 'typed';
type Event =
  | 'auto accepted' | 'auto refused' | 'auto failed'
  | 'tap accepted' | 'tap refused' | 'tap failed'
  | 'vehicle' | 'payment' | 'sheet again'
  | 'link same text' | 'link other code'
  | 'history completed' | 'history fails' | 'history pending';

const CODE: Record<Origin, string> = { home: 'HOME10', signup: 'SIGN10', link: 'LINK10', carried: 'CARRY10', typed: 'TYPED10' };
const AUTO: Record<Origin, boolean> = { home: true, signup: true, link: false, carried: true, typed: false };
const PROMO_ID = '44444444-4444-4444-8444-444444444444';
const FARE = { triciclo: 1250, auto: 1450 };

interface Cell { field: string; checks: number; discount: number; sent: string | null; message: string | null }

function expected(origin: Origin, event: Event): Cell {
  const code = CODE[origin];
  const auto = AUTO[origin];
  const base = auto ? 1 : 0;
  const accepted = (checks: number, fare: number): Cell => ({ field: code, checks, discount: Math.floor(fare / 10), sent: PROMO_ID, message: null });
  const none = (checks: number, field = code, message: string | null = null): Cell => ({ field, checks, discount: 0, sent: null, message });
  switch (event) {
    case 'auto accepted': return auto ? accepted(1, FARE.triciclo) : none(0);
    case 'auto refused':
      if (!auto) return none(0);
      return origin === 'home' ? none(1, '') : none(1, code, 'Código expirado');
    case 'auto failed': return none(base);
    case 'tap accepted': return accepted(base + 1, FARE.triciclo);
    case 'tap refused': return none(base + 1, code, 'Código expirado');
    case 'tap failed': return none(base + 1, code, 'Error al validar código');
    case 'vehicle': return auto ? accepted(2, FARE.auto) : none(0);
    case 'payment':
    case 'sheet again': return auto ? accepted(2, FARE.triciclo) : none(0);
    case 'link same text': return origin === 'signup' ? accepted(2, FARE.triciclo) : none(base);
    case 'link other code': return { ...none(base), field: 'OTHER10' };
    case 'history completed': return origin === 'home' ? none(1, '') : (auto ? accepted(1, FARE.triciclo) : none(0));
    case 'history fails':
    case 'history pending': return origin === 'home' ? none(1) : (auto ? accepted(1, FARE.triciclo) : none(0));
  }
}

let answer: 'accept' | 'refuse' | 'fail';

async function setUp(origin: Origin) {
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => {
    const { p_fare_amount } = req.body as { p_fare_amount: number };
    if (answer === 'fail') return json({ code: 'XX000', message: 'temporary outage' }, { status: 503 });
    if (answer === 'refuse') return json({ valid: false, error: 'expired' });
    return json({ valid: true, promotion_id: PROMO_ID, discount_amount: Math.floor(p_fare_amount / 10) });
  });
  backend.onPath('/rest/v1/rpc/get_active_promotions', () => json(origin === 'home' ? [{
    id: 'test-promo-home', code: CODE.home, type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null,
    title_es: 'Promoción de prueba', body_es: null, image_url: null, valid_until: null,
  }] : []));
  if (origin === 'signup') {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([{
      code: CODE.signup, type: 'percentage', discount_percent: 10, discount_fixed_cup: null,
      first_ride_only: false, valid_until: null, signup_code: 'SIGN',
    }]));
  }
  if (origin === 'carried') useRideStore.getState().carryPromoCode(CODE.carried);
  await renderScreen(HomeScreen);
  if (origin === 'home') await waitFor(() => getByText(CODE.home));
  if (origin === 'link') await openLink(CODE.link);
  await chooseHotelNacional({ render: false });
  if (origin === 'typed') await typeInto(await openField(), CODE.typed);
  await idle();
}

async function openLink(code: string) {
  setSearchParams({ code });
  await renderScreen(PromoDeepLinkScreen);
}

async function openField() {
  if (!document.querySelector('input[placeholder="Ingresa un código"]')) await press(getByText('Código promocional'));
  return getField('Ingresa un código');
}

async function idle() {
  await waitFor(() => {
    expect(useRideStore.getState().pendingFares).toEqual([]);
    expect(useRideStore.getState().promoValidating).toBe(false);
  });
  await sleep(150);
  await waitFor(() => expect(useRideStore.getState().promoValidating).toBe(false));
}

async function apply(event: Event) {
  const proof: Partial<Record<Event, FirstBookingProof>> = {
    'history completed': 'completed', 'history fails': 'failed', 'history pending': 'pending',
  };
  if (event.startsWith('tap ')) {
    answer = event === 'tap accepted' ? 'accept' : event === 'tap refused' ? 'refuse' : 'fail';
    await openField();
    await press(getButton('Aplicar'));
  } else if (event === 'vehicle') await press(card('Auto'));
  else if (event === 'payment') await priceAgain();
  else if (event === 'sheet again') await reopenBookingThroughMap();
  else if (event === 'link same text') await openLink(useRideStore.getState().promoCode);
  else if (event === 'link other code') await openLink('OTHER10');
  else if (proof[event]) await act(async () => { useRideStore.getState().setHomeHistory(RIDER.id, proof[event]!); });
  await idle();
}

function observed(): Cell {
  const s = useRideStore.getState();
  const result = promoResultOf(s);
  const text = screenText();
  return {
    field: s.promoCode,
    checks: checks(),
    discount: result?.valid ? result.discountAmount : 0,
    sent: result?.valid ? result.promotionId ?? null : null,
    message: ['Código expirado', 'Error al validar código', 'Código inválido'].find((m) => text.includes(m)) ?? null,
  };
}

const ORIGINS: Origin[] = ['home', 'signup', 'link', 'carried', 'typed'];
const EVENTS: Event[] = [
  'auto accepted', 'auto refused', 'auto failed', 'tap accepted', 'tap refused', 'tap failed',
  'vehicle', 'payment', 'sheet again', 'link same text', 'link other code',
  'history completed', 'history fails', 'history pending',
];

// Codex, 0cdf9ebc7, R1: the sheet mounts again after the map and read an emptied field as one nobody wrote.
describe('a sign-up code the rider removed', { timeout: 60_000 }, () => {
  beforeEach(async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
    answer = 'accept';
    await setUp('signup');
    expect(useRideStore.getState().promoCode).toBe(CODE.signup);
    await typeInto(await openField(), '');
    await idle();
  });

  it('does not come back from the map in the same booking', async () => {
    await reopenBookingThroughMap();
    await idle();
    expect(observed()).toEqual({ field: '', checks: 1, discount: 0, sent: null, message: null });
  });

  it('is there again in the next booking', async () => {
    await press(queryAllButtons('Cerrar')[0]!);
    await chooseHotelNacional({ render: false });
    await waitFor(() => expect(useRideStore.getState().promoCode).toBe(CODE.signup));
  });
});

it('the Moto that replaces a ride starts with an empty field, and the sign-up code goes in it', { timeout: 60_000 }, async () => {
  answer = 'accept';
  await setUp('signup');
  await act(async () => {
    useRideStore.getState().startMotoReplacement({
      ...(useRideStore.getState().activeRide ?? {}), id: 'replaced', payment_method: 'cash', requester_rides_along: true,
      pickup_address: 'El Capitolio', pickup_location: { latitude: 23.1352, longitude: -82.3597 },
      dropoff_address: 'Hotel Nacional', dropoff_location: { latitude: 23.1426, longitude: -82.381 },
    } as never);
  });
  if (useRideStore.getState().promoCode !== CODE.signup) await reopenBookingThroughMap();
  await waitFor(() => expect(useRideStore.getState().promoCode).toBe(CODE.signup));
});

describe('the promo field, origin by event', { timeout: 60_000 }, () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it.each(ORIGINS.flatMap((origin) => EVENTS.map((event) => [origin, event] as const)))('%s code, %s', async (origin, event) => {
    answer = event === 'auto refused' ? 'refuse' : event === 'auto failed' ? 'fail' : 'accept';
    await setUp(origin);
    if (!event.startsWith('auto ')) await apply(event);
    expect(observed()).toEqual(expected(origin, event));
  });
});
