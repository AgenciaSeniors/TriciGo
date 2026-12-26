// ============================================================
// The rider's booking sheet says what each price is (TG-106).
//
// Seen in the audit of 2026-12-09:
//   - the Triciclo was "Económico" and cost more than the moto for the same trip;
//   - Triciclo was selected whatever the rider used before;
//   - "Compartir viaje" said "pagas menos" without saying how much, and the
//     preview had the server's 7 % and 4 seats written in the app;
//   - a fare that failed left a disabled button with no way to try again, and
//     re-pricing the same trip turned the button into a spinner;
//   - a code applied to a ride the rider cancelled was gone from the next one;
//   - a delivery without a vehicle showed the flat mensajería price, which is
//     no vehicle's, and the recipient's phone did not fit at half width.
//
// Everything below the screen is real (stores, useRide, rideService) against a
// fake backend over HTTP. Only the Mapbox map is left out.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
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
import { useMotoDeportivaStore } from '@/hooks/useMotoDeportivaStatus';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';
import type { Ride } from '@tricigo/types';
import HomeScreen from '../../../app/(tabs)/index';
import { themeStore } from '@/stores/theme.store';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { painted, textElement } from './renderedContrast';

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
  moto_deportiva: 380,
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
/** platform_config.shared_ride_seats (00861), or null before the migration. */
let shareSeats: number | null;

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
  shareSeats = 4;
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
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min, max_passengers: slug === 'triciclo_basico' ? 6 : null }]
      : []);
  });
  backend.onPath('/rest/v1/platform_config', (req) => {
    if (req.path.includes('shared_ride_seats')) return shareSeats === null ? emptyRestResponse(req) : restRowsResponse(req, [{ value: shareSeats }]);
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

/** The ride being searched for: "Cancelar viaje" and the confirmation in its sheet (TG-114). */
async function cancelTheSearch() {
  await press(getButton('Cancelar viaje'));
  await press(getButton('Cancelar búsqueda'));
  await waitFor(() => expect(useRideStore.getState().flowStep).toBe('idle'));
}

describe('what each vehicle is', () => {
  it('the Triciclo says who fits, and the card has no price per km', async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    expect(screenText()).toContain('Hasta 6 personas');
    expect(screenText()).not.toContain('Económico');
    expect(screenText()).not.toMatch(/CUP por km/);
  }, 30000);

  it('each way to pay says what it means', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{ id: 'w1', user_id: RIDER.id, account_type: 'customer_cash', balance: 5000, held_balance: 0, currency: 'CUP', is_active: true }]));
    await chooseHotelNacional();
    expect(getButton('Efectivo').textContent).toContain('Al conductor');
    expect(getButton('Mixto').textContent).toContain('TriciCoin + efectivo');
    await waitFor(() => expect(getButton('TriciCoin').textContent).toMatch(/Saldo: 5,000/));
  }, 30000);
});

// TG-100: the way to pay, its name and what it means, chosen or not.
it.each([['light', cubanLight], ['dark', cubanDark]] as const)('each way to pay reads at 4.5:1 or more, chosen or not (%s)', async (mode, tokens) => {
  backend.onPath('/rest/v1/wallet_accounts', (req) =>
    restRowsResponse(req, [{ id: 'w1', user_id: RIDER.id, account_type: 'customer_cash', balance: 5000, held_balance: 0, currency: 'CUP', is_active: true }]));
  try {
    await chooseHotelNacional();
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await waitFor(() => expect(getButton('TriciCoin').textContent).toMatch(/Saldo/));
    const low: string[] = [];
    for (const chosen of ['Efectivo', 'Mixto', 'TriciCoin']) {
      await press(getButton(chosen));
      for (const name of ['Efectivo', 'Mixto', 'TriciCoin']) {
        for (const el of Array.from(getButton(name).querySelectorAll<HTMLElement>('*')).filter((n) => !n.children.length && n.textContent)) {
          const p = painted(el, tokens.bg.paper);
          if (p.ratio < 4.5) low.push(`${chosen} chosen, ${el.textContent}: ${p.text} on ${p.background}, ${p.ratio.toFixed(2)}`);
        }
      }
    }
    expect(low).toEqual([]);
  } finally {
    themeStore.setState({ resolvedScheme: 'light' } as never);
  }
}, 30000);

// The same tint under the chosen service and «Compartir viaje», and a Moto Deportiva nobody can ask for now.
it.each([['light', cubanLight], ['dark', cubanDark]] as const)('the chosen service, sharing it and a locked one read at 4.5:1 or more (%s)', async (mode, tokens) => {
  await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
  backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'offline', waiting: false }));
  try {
    await chooseHotelNacional();
    await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
    await press(await waitFor(shareSwitch));
    const texts = [
      ...Array.from(card('Triciclo').querySelectorAll<HTMLElement>('*')).filter((el) => /CUP$/.test(el.textContent ?? '') && !el.children.length),
      textElement('Compartir viaje'),
      await waitFor(() => textElement('Avísame')),
    ];
    expect(texts).toHaveLength(3);
    const low = texts.map((el) => ({ el, p: painted(el, tokens.bg.paper) })).filter(({ p }) => p.ratio < 4.5)
      .map(({ el, p }) => `${el.textContent}: ${p.text} on ${p.background}, ${p.ratio.toFixed(2)}`);
    expect(low).toEqual([]);
    // Its name and its reason take their colour from a class: nothing may dim them.
    for (let el: HTMLElement | null = card('Moto Deportiva'); el; el = el.parentElement) expect(getComputedStyle(el).opacity || '1').toBe('1');
  } finally {
    themeStore.setState({ resolvedScheme: 'light' } as never);
  }
}, 30000);

// Eduardo, 25/12: the app used to pick Moto by itself, at another price, with its button ready.
describe('the chosen Moto Deportiva stops being available', () => {
  const status = (value: string) => act(async () => { useMotoDeportivaStore.getState().setStatus({ status: value, waiting: false } as never); });
  const D = { ns: 'rider' };
  const marked = (name: string) => getComputedStyle(card(name)).borderTopWidth === '2px';
  const motoStays = (reason: string) => {
    expect(useRideStore.getState().draft.serviceType).toBe('moto_deportiva');
    expect(marked('Moto Deportiva')).toBe(true);
    expect(card('Moto Deportiva').textContent).toContain(reason);
    expect(marked('Moto')).toBe(false);
    expect(isDisabled(getButton(tr('home.web_not_available', D)))).toBe(true);
    expect(screenText()).toContain(`Moto Deportiva: ${reason}`);
    expect(screenText()).not.toContain('Solicitar viaje');
  };
  beforeEach(async () => {
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    await chooseHotelNacional();
    await press(await waitFor(() => card('Moto Deportiva')));
    await waitFor(() => getButton('Solicitar viaje Moto Deportiva · 380 CUP'));
  });
  afterEach(() => { useMotoDeportivaStore.setState({ status: null }); });

  it.each([
    ['busy', 'moto_deportiva.busy'], ['offline', 'moto_deportiva.unavailable'], ['hidden', 'moto_deportiva.unavailable'],
  ])('%s: it stays chosen, says why, and nothing can be requested until it is back', async (value, key) => {
    await status(value);
    motoStays(tr(key, D));
    await priceAgain();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    motoStays(tr(key, D));
    await status('available');
    await waitFor(() => getButton('Solicitar viaje Moto Deportiva · 380 CUP'));
    expect(requests('/rest/v1/rides').filter((r) => r.method === 'POST')).toEqual([]);
  }, 30000);

  it('a company pays: it says for what it is not available, and another vehicle can be asked for', async () => {
    await act(async () => { useRideStore.setState((s) => ({ draft: { ...s.draft, corporateAccountId: '55555555-5555-4555-8555-555555555555' } })); });
    motoStays(tr('moto_deportiva.mode_blocked', D));
    await press(card('Moto'));
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
  }, 30000);
});

// TG-101: the box stayed pale in dark, with its texts in the light ink of the theme.
it.each([['light', colors.neutral[50]], ['dark', cubanDark.bg.elev2]] as const)('the box of a mixed payment is a surface of the theme (%s)', async (scheme, surface) => {
  const before = themeStore.getState().mode;
  try {
    themeStore.getState().setMode(scheme);
    await chooseHotelNacional();
    await press(getButton('Mixto'));
    const box = await waitFor(() => document.querySelector<HTMLElement>('[data-testid="mixed-payment"]')!);
    const expected = document.createElement('div');
    expected.style.backgroundColor = surface;
    expect(getComputedStyle(box).backgroundColor).toBe(expected.style.backgroundColor);
  } finally {
    themeStore.getState().setMode(before);
  }
}, 30000);

describe('the vehicle selected before a tap', () => {
  it('with no history, the cheapest one', async () => {
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
  }, 30000);

  it('the last one used', async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'auto_standard');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Auto · 1,450 CUP'));
  }, 30000);

  it('for two people, the cheapest with seats for both (not the moto)', async () => {
    useRideStore.getState().setPassengerCount(2);
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  }, 30000);

  it('a vehicle the rider taps stays when the trip is priced again', async () => {
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    await press(card('Auto'));
    await waitFor(() => getButton(/^Solicitar viaje Auto/));
    await priceAgain();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    expect(useRideStore.getState().draft.serviceType).toBe('auto_standard');
    getButton(/^Solicitar viaje Auto/);
  }, 30000);

  it('sharing is choosing the Triciclo: saying that one person less goes does not change it for the Moto', async () => {
    useRideStore.getState().setPassengerCount(2);
    await chooseHotelNacional();
    await waitFor(() => getButton(/^Solicitar viaje Triciclo/));
    await press(shareSwitch());
    const seats = getByText('¿Cuántos van contigo?').parentElement!;
    await press(Array.from(seats.querySelectorAll('*')).find((el) => !el.children.length && el.textContent === '−')!.closest('[tabindex]')!);
    await sleep(0);
    expect(useRideStore.getState().draft).toMatchObject({ passengerCount: 1, shareRide: true, serviceType: 'triciclo_basico' });
    getButton(/^Solicitar viaje Triciclo/);
  }, 30000);

  it('while the other prices are on their way the button prices nothing: the selection may still move', async () => {
    const release = hold('moto_standard');
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual(['moto_standard']));
    // The Triciclo (the store's own) has its price, and it is not requestable.
    expect(useRideStore.getState().allFareEstimates?.triciclo_basico).toBeTruthy();
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(isDisabled(getButton('Calculando...'))).toBe(true);
    await release();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
  }, 30000);

  it('the same trip priced again does not move the selection, even if another one got cheaper', async () => {
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    const moto = MIN_FARE.moto_standard!;
    MIN_FARE.moto_standard = 2000;
    try {
      await priceAgain();
      await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
      await sleep(50);
      expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');
      await waitFor(() => getButton('Solicitar viaje Moto · 2,000 CUP'));
    } finally {
      MIN_FARE.moto_standard = moto;
    }
  }, 30000);

  it('a second person while the vehicles that fit are being priced again: nothing to request until one is chosen', async () => {
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    const releases = ['triciclo_basico', 'auto_standard', 'auto_confort'].map(hold);
    await priceAgain();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toHaveLength(3));
    await act(async () => { useRideStore.getState().setPassengerCount(2); });
    // The Moto has one seat: it is not offered for two.
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(isDisabled(getButton('Calculando...'))).toBe(true);
    for (const release of releases) await release();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  }, 30000);

  it('a second person and no vehicle that fits has a price: "Reintentar", never the Moto', async () => {
    for (const slug of ['triciclo_basico', 'auto_standard', 'auto_confort']) failing.add(slug);
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    await act(async () => { useRideStore.getState().setPassengerCount(2); });
    const retry = await waitFor(() => getButton('Reintentar'));
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');

    failing.clear();
    await press(retry);
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  }, 30000);

  it('"Cambiar a Moto" after the app was opened again gives the Moto, not the last vehicle used', async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'auto_standard');
    // Opened again while searching: the draft is the default one, the ride comes from the server.
    useRideStore.setState({
      activeRide: {
        id: RIDE_ID, customer_id: RIDER.id, status: 'searching', service_type: 'moto_deportiva',
        created_at: new Date(Date.now() - 200_000).toISOString(), scheduled_at: null, payment_method: 'cash',
        pickup_location: { latitude: 23.1357, longitude: -82.3666 }, pickup_address: 'Capitolio',
        dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Hotel Nacional',
        estimated_fare_cup: 380,
      } as never,
      flowStep: 'searching',
    });
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto'), 10000));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('selecting'));
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]), 10000);
    await sleep(100);
    expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');
    const request = await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    await press(request);
    const insert = await waitFor(() => {
      const posted = requests('/rest/v1/rides').find((req) => req.method === 'POST');
      expect(posted).toBeDefined();
      return posted;
    });
    expect(insert?.body).toMatchObject({ service_type: 'moto_standard' });
    expect(insert?.body).not.toHaveProperty('requester_rides_along');
  }, 30000);

  it('requesting a ride remembers its vehicle for the next booking', async () => {
    await chooseHotelNacional();
    await press(card('Auto'));
    await press(await waitFor(() => getButton('Solicitar viaje Auto · 1,450 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    await waitFor(async () => expect(await AsyncStorage.getItem(LAST_SERVICE)).toBe('auto_standard'));
  }, 30000);
});

describe('how many people travel (TG-478)', () => {
  const people = (n: number) => act(async () => { useRideStore.getState().setPassengerCount(n); });
  const rideBody = () => requests('/rest/v1/rides').find((r) => r.method === 'POST')!.body as Record<string, unknown>;

  it('the number the rider picks goes to the server', async () => {
    useRideStore.getState().setPassengerCount(3);
    await chooseHotelNacional();
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    expect(rideBody()).toMatchObject({ passenger_count: 3, shared_ride: false, shared_ride_seats_occupied: null });
  }, 30000);

  it('sharing the trip, it is the number of seats the rider takes', async () => {
    useRideStore.getState().setPassengerCount(2);
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await press(shareSwitch());
    await press(await waitFor(() => getButton(/^Solicitar viaje Triciclo/)));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    expect(rideBody()).toMatchObject({ passenger_count: 2, shared_ride: true, shared_ride_seats_occupied: 2 });
  }, 30000);

  it('a Moto the rider tapped does not take three: the button is off and says why, until another vehicle or fewer people', async () => {
    await chooseHotelNacional();
    await press(card('Moto'));
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    await people(3);
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(document.querySelector('[data-testid="fare-problem"]')?.textContent).toBe('En moto cabe 1 persona. Elige otro vehículo.');
    const off = getButton('No caben todos');
    expect(isDisabled(off)).toBe(true);
    await press(off);
    await sleep(50);
    expect(requests('/rest/v1/rides').filter((r) => r.method === 'POST')).toHaveLength(0);

    await people(1);
    getButton('Solicitar viaje Moto · 580 CUP');
    expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull();
    await people(3);
    await press(card('Auto'));
    await waitFor(() => getButton('Solicitar viaje Auto · 1,450 CUP'));
    expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull();
  }, 30000);

  it.each([
    { lng: 'es', auto: 'En auto caben 4 personas. Elige otro vehículo.' },
    { lng: 'en', auto: 'A car takes 4 people. Choose another vehicle.' },
    { lng: 'pt', auto: 'No carro cabem 4 pessoas. Escolha outro veículo.' },
  ])('five people do not fit in a car the rider tapped, four do ($lng)', async ({ lng, auto }) => {
    await chooseHotelNacional();
    await press(card('Auto'));
    await act(async () => { await i18n.changeLanguage(lng); });
    const problem = () => document.querySelector('[data-testid="fare-problem"]')?.textContent;
    await people(4);
    expect(problem()).toBeUndefined();
    await people(5);
    expect(problem()).toBe(auto);
  }, 30000);

  it.each([4, 6])('%i people travel in a Triciclo, and the number goes to the server', async (n) => {
    await chooseHotelNacional();
    await press(card('Triciclo'));
    await people(n);
    expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull();
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP')));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    expect(rideBody()).toMatchObject({ service_type: 'triciclo_basico', passenger_count: n, shared_ride: false });
  }, 30000);

  it('six people and nothing tapped: the Triciclo is chosen for them, and the counter stops there', async () => {
    useRideStore.getState().setPassengerCount(5);
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    // The counter's buttons have no role: the row of "Pasajeros".
    const plus = Array.from(getByText('Pasajeros').parentElement!.querySelectorAll<HTMLElement>('[tabindex]')).at(-1)!;
    await press(plus);
    expect(useRideStore.getState().draft.passengerCount).toBe(6);
    await press(plus);
    expect(useRideStore.getState().draft.passengerCount).toBe(6);
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
  }, 30000);

  it('more people than a shared trip takes: it is not offered, and one turned on goes off without lowering the count', async () => {
    useRideStore.getState().setPassengerCount(3);
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await press(shareSwitch());
    // 7 % of 1,250 for the one free seat of 4.
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,163 CUP'));
    // The count grows with another vehicle on screen.
    await press(card('Auto'));
    await people(5);
    await press(card('Triciclo'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    expect(shareSwitch()).toBeNull();
    expect(useRideStore.getState().draft).toMatchObject({ passengerCount: 5, shareRide: false });
    await people(3);
    expect(shareSwitch()).not.toBeNull();
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
  }, 30000);

  it.each([4, null])('the shared discount counts 4 seats, not the 6 people of the Triciclo (setting: %s)', async (seats) => {
    shareSeats = seats;
    await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await press(shareSwitch());
    // 3 free seats: 21 %, 262 CUP.
    await waitFor(() => getButton('Solicitar viaje Triciclo · 988 CUP'));
  }, 30000);
});

describe('Moto Deportiva replacement with ride slots', { timeout: 30_000 }, () => {
  const label = (key: string) => tr('guest_ride.' + key, { ns: 'rider' });
  const motoRequest = 'Solicitar viaje Moto · 580 CUP';
  const inserts = () => requests('/rest/v1/rides').filter((req) => req.method === 'POST');

  function searchingMoto(overrides: Partial<Ride> = {}): Ride {
    return {
      id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id,
      status: 'searching', driver_id: null, service_type: 'moto_deportiva',
      requester_rides_along: false, payment_method: 'cash', ride_mode: 'passenger',
      pickup_location: { latitude: 23.1357, longitude: -82.3666 }, pickup_address: 'Guest origin',
      dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Guest destination',
      created_at: new Date(Date.now() - 200_000).toISOString(), estimated_fare_cup: 380,
      ...overrides,
    } as Ride;
  }

  it.each([false, true])('replaces a restored guest ride with guest booking flag %s (B1)', async (enabled) => {
    useRideStore.setState({ guestRidesEnabled: enabled, trackingRideSlots: true });
    useRideStore.getState().setActiveRide(searchingMoto());
    useRideStore.getState().setFlowStep('searching');
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    const request = await waitFor(() => getButton(motoRequest));
    // On a cold start the contact is entered again, as in the web booking form.
    const phone = document.querySelector<HTMLInputElement>(`input[aria-label="${label('phone')}"]`);
    if (phone) {
      await typeInto(getField(label('name')), 'Mara Prueba');
      await typeInto(phone, '5 000 0100');
    }
    await press(request);
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]?.body).toMatchObject({
      service_type: 'moto_standard', requester_rides_along: false,
      passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
    });
  });

  it('leaves a completed ride selected for review instead of replacing it (B2)', async () => {
    const moto = searchingMoto();
    const own = searchingMoto({ id: RIDE_ID, requester_rides_along: true });
    useRideStore.setState({ trackingRideSlots: true });
    useRideStore.getState().setActiveRide(own);
    useRideStore.getState().setActiveRide(moto);
    useRideStore.getState().setFlowStep('searching');
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ error: 'ride_already_closed', status: 'completed' }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes(`id=eq.${moto.id}`)
      ? [{ ...moto, status: 'completed' }]
      : []));

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    await waitFor(() => expect(useRideStore.getState().pendingReviewsById[moto.id]?.status).toBe('completed'));
    expect(useRideStore.getState()).toMatchObject({
      flowStep: 'completed', selectedRideId: moto.id, activeRide: { id: moto.id, status: 'completed' },
      activeRidesById: { [own.id]: own },
    });
    expect(screenText()).toContain(label('rate'));
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(inserts()).toHaveLength(0);
  });

  it.each(['submitted', 'abandoned'])('restores the paused reservation after the replacement is %s (R1)', async (outcome) => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    const store = useRideStore.getState();
    store.setPickup('Paused origin', { latitude: 23.1426, longitude: -82.381 }, 'Meet at the side entrance');
    store.setDropoff('Paused destination', { latitude: 23.1406, longitude: -82.421 });
    store.setServiceType('auto_standard');
    store.setPaymentMethod('tricicoin');
    store.setGuestContact({ name: 'Mara Prueba', phone: '+5350000100' });
    store.setPromoCode('PAUSED');
    store.setFlowStep('selecting');
    const paused = useRideStore.getState().draft;
    const moto = searchingMoto({ requester_rides_along: true });
    store.setActiveRide(moto);
    store.selectRide(moto.id);

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    const request = await waitFor(() => getButton(motoRequest));
    if (outcome === 'submitted') {
      await press(request);
    } else {
      await press(getButton(tr('close', { ns: 'common' })));
      // Let the home screen finish looking up the fake phone's location before resuming.
      await waitFor(() => expect(useRideStore.getState().prefetchedPickup?.address).toBe('23.13520, -82.35970'), 10_000);
    }
    await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toBe('Paused origin'));
    expect(useRideStore.getState().draft).toEqual(paused);
    expect(useRideStore.getState().promoCode).toBe('PAUSED');
    await press(getButton(label('resume')));
    expect(useRideStore.getState().flowStep).toBe('selecting');
    expect(useRideStore.getState().draft).toEqual(paused);
    if (outcome === 'submitted') {
      expect(inserts()[0]?.body).toMatchObject({ pickup_address: 'Guest origin', dropoff_address: 'Guest destination' });
      expect(inserts()[0]?.body).not.toHaveProperty('requester_rides_along');
    } else expect(inserts()).toHaveLength(0);
  });

  const STOP = { address: 'Parada Prado', location: { latitude: 23.1395, longitude: -82.3601 } };
  const serveStops = (rideId: string) => backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([{
    id: '66666666-6666-4666-8666-666666666666', ride_id: rideId, sort_order: 1, address: STOP.address,
    latitude: STOP.location.latitude, longitude: STOP.location.longitude, created_at: new Date().toISOString(),
  }]));

  it.each([false, true])('the Moto keeps the stops of the replaced ride, with a paused booking %s (B3)', async (paused) => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(164));
    backend.onPath('/rest/v1/rpc/create_ride_with_stops', (req) => json({
      ...(req.body as { p_ride: object }).p_ride, id: RIDE_ID, status: 'searching', created_at: new Date().toISOString(),
    }));
    const moto = searchingMoto({ requester_rides_along: true });
    serveStops(moto.id);
    const store = useRideStore.getState();
    if (paused) {
      store.setPickup('Paused origin', { latitude: 23.1426, longitude: -82.381 });
      store.setDropoff('Paused destination', { latitude: 23.1406, longitude: -82.421 });
      store.addWaypoint();
      store.updateWaypoint(0, 'Paused stop', { latitude: 23.1225, longitude: -82.3854 });
      store.setFlowStep('selecting');
    }
    const pausedDraft = useRideStore.getState().draft;
    store.setActiveRide(moto);
    if (paused) store.selectRide(moto.id);
    else store.setFlowStep('searching');

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    // The stop is in the new booking and in its price: 580 + 164.
    const request = await waitFor(() => getButton('Solicitar viaje Moto · 744 CUP'), 10_000);
    expect(useRideStore.getState().draft.waypoints).toEqual([STOP]);
    await press(request);
    const created = await waitFor(() => {
      const calls = requests('/rest/v1/rpc/create_ride_with_stops');
      expect(calls).toHaveLength(1);
      return calls[0];
    });
    expect(created?.body).toMatchObject({
      p_ride: { service_type: 'moto_standard', pickup_address: 'Guest origin' },
      p_waypoints: [{ address: STOP.address }],
    });
    if (paused) {
      await waitFor(() => expect(useRideStore.getState().draft.pickup?.address).toBe('Paused origin'));
      expect(useRideStore.getState().draft).toEqual(pausedDraft);
    }
  });

  it('stops it cannot read leave the ride searching: nothing is canceled (B3)', async () => {
    useRideStore.setState({ trackingRideSlots: true });
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json({ code: 'XX000', message: 'boom' }, { status: 500 }));
    const moto = searchingMoto({ requester_rides_along: true });
    useRideStore.getState().setActiveRide(moto);
    useRideStore.getState().setFlowStep('searching');

    await renderScreen(HomeScreen);
    const change = await waitFor(() => getButton('Cambiar a Moto'));
    // The map of the search reads them too (TG-8).
    const read = requests('/rest/v1/rpc/get_ride_waypoints_with_coords').length;
    await press(change);
    await waitFor(() => expect(requests('/rest/v1/rpc/get_ride_waypoints_with_coords')).toHaveLength(read + 1));
    await sleep(100);
    expect(requests('/rest/v1/rpc/cancel_ride')).toHaveLength(0);
    expect(useRideStore.getState()).toMatchObject({ flowStep: 'searching', activeRide: { id: moto.id } });
  });
});

describe('"Compartir viaje" with the server\'s terms', () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  it('7 % a free seat: says how much, and the price takes it off', async () => {
    await chooseHotelNacional();
    // 1,250 × 3 free seats × 7 % = 262.5 → 262, like the server (00559).
    await waitFor(() => expect(screenText()).toContain('Pagas 262 CUP menos.'));
    await press(shareSwitch());
    await waitFor(() => getButton('Solicitar viaje Triciclo · 988 CUP'));
    expect(document.querySelector('[data-testid="fare-line-share"]')?.textContent).toBe('Descuento por compartir el viaje-262 CUP');
    expect(screenText()).toContain('3 asientos libres: pagas 262 CUP menos');
  }, 30000);

  it('another setting on the server, another amount (5 % → 187)', async () => {
    sharePct = 5;
    await chooseHotelNacional();
    await waitFor(() => expect(screenText()).toContain('Pagas 187 CUP menos.'));
    await press(shareSwitch());
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,063 CUP'));
  }, 30000);

  it('without the terms, no amount and nothing taken off', async () => {
    sharePct = 'fail';
    await chooseHotelNacional();
    await waitFor(() => expect(screenText()).toContain('El conductor puede recoger gente en los asientos libres y pagas menos'));
    await press(shareSwitch());
    await waitFor(() => expect(useRideStore.getState().draft.shareRide).toBe(true));
    getButton('Solicitar viaje Triciclo · 1,250 CUP');
    expect(document.querySelector('[data-testid="fare-line-share"]')).toBeNull();
  }, 30000);
});

describe('a price on its way, or one that failed', () => {
  it('pricing the same trip again keeps the price on screen and the button says it is updating', async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    const release = hold('triciclo_basico');
    await priceAgain();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual(['triciclo_basico']));
    // #1461's rule (TG-79): no request at a price about to change; "updating", not "Calculando".
    expect(isDisabled(getButton('Actualizando tarifa…'))).toBe(true);
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(screenText()).not.toContain('Calculando...');
    expect(screenText()).toContain('1,250 CUP');
    await release();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  }, 30000);

  it('a stop says what it adds to the price (#1461\'s line)', async () => {
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(164));
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    expect(document.querySelector('[data-testid="fare-line-stops"]')).toBeNull();
    await act(async () => {
      const store = useRideStore.getState();
      store.addWaypoint();
      store.updateWaypoint(0, 'Plaza de la Revolución', { latitude: 23.1225, longitude: -82.3854 });
    });
    await waitFor(() => getButton('Solicitar viaje Moto · 744 CUP'));
    expect(document.querySelector('[data-testid="fare-line-stops"]')?.textContent).toBe('Recargo por paradas+164 CUP');
    // TG-36: and the trip on its own, so the two lines add up to the button.
    expect(document.querySelector('[data-testid="fare-line-trip"]')?.textContent).toBe('Tarifa del viaje580 CUP');
  }, 30000);

  it('a fare that failed says so above "Reintentar", which prices the trip again', async () => {
    failing.add('auto_confort');
    await chooseHotelNacional();
    await press(card('Confort'));
    const retry = await waitFor(() => getButton('Reintentar'));
    expect(isDisabled(retry)).toBe(false);
    // No error of its own (it failed while another vehicle was selected): a sentence that says it.
    expect(document.querySelector('[data-testid="fare-problem"]')?.textContent).toBe('No pudimos calcular la tarifa');

    failing.delete('auto_confort');
    await press(retry);
    await waitFor(() => getButton('Solicitar viaje Confort · 1,885 CUP'));
    expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull();
  }, 30000);

  it('the last vehicle used without a price: the cheapest priced one, and no error of the other', async () => {
    await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico');
    failing.add('triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Moto · 580 CUP'));
    expect(screenText()).not.toContain('boom');
    expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull();
  }, 30000);

  it('a point outside Cuba: the reason, and a button that does not try again', async () => {
    await chooseHotelNacional();
    await act(async () => { useRideStore.getState().setDropoff('Miami', { latitude: 25.77, longitude: -80.19 }); });
    await waitFor(() => expect(screenText()).toContain('El destino está fuera de Cuba'));
    expect(isDisabled(getButton('Fuera del área de servicio'))).toBe(true);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
  }, 30000);
});

describe('a promo code', () => {
  beforeEach(async () => { await AsyncStorage.setItem(LAST_SERVICE, 'triciclo_basico'); });

  async function applyCode(code: string) {
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), code);
    await press(getButton('Aplicar'));
  }

  it('is a line of the price, not a second green box', async () => {
    await chooseHotelNacional();
    await applyCode('AMIGO10');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    expect(document.querySelector('[data-testid="fare-line-discount"]')?.textContent).toBe('Descuento (AMIGO10)-125 CUP');
    expect(screenText()).not.toMatch(/¡Descuento de/);
  }, 30000);

  // TG-100 round 2 (R1): the original fare, struck through, on the summary
  // box's translucent orange over the sheet.
  it.each([
    ['light', cubanLight],
    ['dark', cubanDark],
  ] as const)('the struck-through original fare reads at 4.5:1 or more (%s)', async (mode, tokens) => {
    themeStore.setState({ resolvedScheme: mode } as never);
    try {
      await chooseHotelNacional();
      await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
      await applyCode('AMIGO10');
      await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
      // The vehicle card also says 1,250 CUP: the original fare is the struck-through one.
      const struck = Array.from(document.querySelectorAll<HTMLElement>('*')).filter(
        (el) => el.textContent === '1,250 CUP' && !el.children.length
          && /line-through/.test(getComputedStyle(el).textDecorationLine + getComputedStyle(el).textDecoration),
      );
      expect(struck).toHaveLength(1);
      const original = struck[0]!;
      const p = painted(original, tokens.bg.paper);
      expect(p.ratio, `${mode}: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
    } finally {
      themeStore.setState({ resolvedScheme: 'light' } as never);
    }
  }, 30000);

  it('comes back after the rider cancels the ride, and is checked again without a tap', async () => {
    await chooseHotelNacional();
    await applyCode('AMIGO10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    await cancelTheSearch();
    expect(useRideStore.getState().promoCode).toBe('AMIGO10');
    const checksBefore = requests('/rest/v1/rpc/validate_promo_code').length;

    await chooseHotelNacional({ render: false });
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    expect(document.querySelector('[data-testid="fare-line-discount"]')?.textContent).toBe('Descuento (AMIGO10)-125 CUP');
    expect(requests('/rest/v1/rpc/validate_promo_code').length).toBe(checksBefore + 1);
  }, 30000);

  it('carried to a delivery it stays in the field, and nothing applies it without a tap', async () => {
    await chooseHotelNacional();
    await applyCode('AMIGO10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    await cancelTheSearch();

    await chooseHotelNacional({ render: false });
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    const before = checks();
    await sleep(800);
    expect(checks()).toBe(before);
    expect(useRideStore.getState().promoCode).toBe('AMIGO10');
    expect(useRideStore.getState().promoResult).toBeNull();
    getButton('Solicitar envío · 580 CUP');
  }, 30000);

  it('the signup code carried to a delivery: its own rule, checked once, and no loop', async () => {
    backend.onPath('/rest/v1/rpc/get_my_signup_promotion', () => json([{
      code: 'VIGO10', type: 'percentage', discount_percent: 10, discount_fixed_cup: null,
      first_ride_only: false, valid_until: null, signup_code: 'VIGO',
    }]));
    await chooseHotelNacional();
    // Filled in and checked without a tap (00665).
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    await cancelTheSearch();
    expect(useRideStore.getState().carriedPromoCode).toBe('VIGO10');

    const atNextBooking = checks();
    await chooseHotelNacional({ render: false });
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    // The signup effect checks it; the carried one leaves it to it.
    expect(checks()).toBe(atNextBooking + 1);

    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    const afterDelivery = checks();
    await sleep(800);
    expect(checks()).toBe(afterDelivery);
    expect(useRideStore.getState().promoResult).toBeNull();
  }, 30000);

  it('a ride that turns out completed spent the code: it is not carried', async () => {
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: false, error: 'ride_already_closed', status: 'completed' }));
    await chooseHotelNacional();
    await applyCode('AMIGO10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    await cancelTheSearch();
    expect(useRideStore.getState().promoCode).toBe('');
    expect(useRideStore.getState().carriedPromoCode).toBeNull();
  }, 30000);

  it('a ride already closed as canceled gave the use back: the code comes back', async () => {
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: false, error: 'ride_already_closed', status: 'canceled' }));
    await chooseHotelNacional();
    await applyCode('AMIGO10');
    await press(await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP')));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    await cancelTheSearch();
    expect(useRideStore.getState().promoCode).toBe('AMIGO10');
  }, 30000);
});

describe('a delivery', () => {
  it('each vehicle shows its price, and the delivery costs the chosen one\'s', async () => {
    await chooseHotelNacional();
    await press(card('Mensajería'));
    // The moto comes chosen, as on the web.
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    expect(getButton('Moto').textContent).toContain('580 CUP');
    expect(getButton('Auto').textContent).toContain('1,450 CUP');
    await press(getButton('Triciclo'));
    await waitFor(() => getButton('Solicitar envío · 1,250 CUP'));
    // The flat mensajería price is no vehicle's.
    expect(screenText()).not.toContain('700 CUP');
  }, 30000);

  it('with a zone minimum on the passenger fares, each vehicle still shows its delivery price', async () => {
    // TG-36: a zone minimum raises the passenger quote; a delivery keeps its own copy.
    backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
      json(['moto_standard', 'auto_standard'].map((service_type) => ({ service_type, min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }))));
    // The quote shares its zone minimums per route for 20 s (ride.service dedupe): the
    // earlier tests priced this same trip without them. Move the clock past that window.
    const realNow = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 60_000);
    try {
      await chooseHotelNacional();
      // The minimum is on: the passenger cards show it.
      await waitFor(() => expect(card('Moto').textContent).toContain('24,500 CUP'));
      expect(card('Auto').textContent).toContain('24,500 CUP');
      await press(card('Mensajería'));
      await waitFor(() => getButton('Solicitar envío · 580 CUP'));
      // Each delivery vehicle shows its delivery price, not the passenger one.
      expect(getButton('Moto').textContent).toBe('Moto580 CUP');
      expect(getButton('Auto').textContent).toBe('Auto1,450 CUP');
      await press(getButton('Auto'));
      await waitFor(() => getButton('Solicitar envío · 1,450 CUP'));
      expect(getButton('Auto').textContent).toBe('Auto1,450 CUP');
    } finally {
      clock.mockRestore();
    }
  }, 30000);

  describe('a code applied to one kind of ride, under a zone minimum', () => {
    /** A zone minimum on the passenger Moto and Auto, with the clock past the 20 s dedupe window. */
    async function withZoneMinimum(run: () => Promise<void>) {
      backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
        json(['moto_standard', 'auto_standard'].map((service_type) => ({ service_type, min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }))));
      const realNow = Date.now.bind(Date);
      const clock = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 60_000);
      try { await run(); } finally { clock.mockRestore(); }
    }
    async function applyAmigo10() {
      await press(getByText('Código promocional'));
      await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
      await press(getButton('Aplicar'));
    }

    it('a Moto ride\'s discount does not follow to a delivery by Moto', async () => {
      await withZoneMinimum(async () => {
        await chooseHotelNacional();
        await press(await waitFor(() => card('Moto')));
        await waitFor(() => getButton('Solicitar viaje Moto · 24,500 CUP'));
        await applyAmigo10();
        await waitFor(() => getButton('Solicitar viaje Moto · 22,050 CUP'));
        await press(card('Mensajería'));
        // The same slug (moto_standard), another quote: the 2,450 off was the ride's.
        await waitFor(() => getButton('Solicitar envío · 580 CUP'));
        expect(useRideStore.getState().promoResult).toBeNull();
      });
    }, 30000);

    it('a delivery\'s discount does not follow to a Moto ride', async () => {
      await withZoneMinimum(async () => {
        await chooseHotelNacional();
        await press(await waitFor(() => card('Mensajería')));
        await waitFor(() => getButton('Solicitar envío · 580 CUP'));
        await applyAmigo10();
        await waitFor(() => getButton('Solicitar envío · 522 CUP'));
        await press(card('Moto'));
        await waitFor(() => getButton('Solicitar viaje Moto · 24,500 CUP'));
        expect(useRideStore.getState().promoResult).toBeNull();
      });
    }, 30000);
  });

  it('another vehicle drops a discount priced on the previous one', async () => {
    await chooseHotelNacional();
    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Solicitar envío · 522 CUP'));
    await press(getButton('Auto'));
    // 1,450 − 58 would be the moto's discount on the auto's fare; the server prices it on 1,450.
    await waitFor(() => getButton('Solicitar envío · 1,450 CUP'));
    expect(useRideStore.getState().promoResult).toBeNull();
  }, 30000);

  it('without a vehicle a code has no price to go on: not the flat mensajería fare', async () => {
    await chooseHotelNacional();
    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    await typeInto(getField('Peso estimado (kg)'), '400');
    await waitFor(() => getButton('Elige el vehículo del envío'));
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    const before = checks();
    await press(getButton('Aplicar'));
    await waitFor(() => expect(useRideStore.getState().promoResult?.valid).toBe(false));
    expect(checks()).toBe(before);
  }, 30000);

  it('a package no vehicle can take leaves no price: the button asks for a vehicle', async () => {
    await chooseHotelNacional();
    await press(card('Mensajería'));
    await waitFor(() => getButton('Solicitar envío · 580 CUP'));
    // 400 kg is more than any vehicle takes (300): the moto is no longer chosen.
    await typeInto(getField('Peso estimado (kg)'), '400');
    const cta = await waitFor(() => getButton('Elige el vehículo del envío'));
    expect(isDisabled(cta)).toBe(true);
    expect(screenText()).not.toContain('700 CUP');
    expect(screenText()).not.toContain('Tarifa estimada');
    expect(queryAllButtons(/^Solicitar envío/)).toHaveLength(0);
  }, 30000);

  it('the recipient\'s phone has "+53" in front, and a number of another country hides it', async () => {
    await chooseHotelNacional();
    await press(card('Mensajería'));
    const phone = await waitFor(() => getField('Teléfono del destinatario'));
    const prefix = () => phone.parentElement?.textContent ?? '';
    expect(prefix()).toContain('+53');
    await typeInto(phone, '+15551234567');
    await waitFor(() => expect(prefix()).not.toContain('+53'));
  }, 30000);
});

// TG-357: a trip over 50 km said «Ride distance exceeds maximum allowed (50km)» above «Reintentar»,
// and trying again could not change the distance.
describe('a trip longer than the longest ride priced', () => {
  afterEach(async () => { await i18n.changeLanguage('es'); });

  const VARADERO = { latitude: 23.1557, longitude: -81.2442 }; // ~120 km from Havana

  it('says what to change, in Spanish, and offers no retry', async () => {
    await chooseHotelNacional();
    await act(async () => { useRideStore.getState().setDropoff('Varadero', VARADERO); });
    await waitFor(() => expect(document.querySelector('[data-testid="fare-problem"]')?.textContent)
      .toBe('El viaje mide más de 50 km, el máximo que hacemos. Cambia la recogida o el destino.'));
    expect(isDisabled(getButton('El viaje es demasiado largo'))).toBe(true);
    expect(queryAllButtons('Reintentar')).toHaveLength(0);
    expect(screenText()).not.toContain('exceeds maximum');
  }, 30000);

  // TG-397: the 50 km count the stops. Before, this trip had a price.
  it('says to change the stop when only the stop makes it too long, and prices it again without it', async () => {
    await chooseHotelNacional();
    await act(async () => {
      useRideStore.getState().addWaypoint();
      useRideStore.getState().updateWaypoint(0, 'Varadero', VARADERO);
    });
    await waitFor(() => expect(document.querySelector('[data-testid="fare-problem"]')?.textContent)
      .toBe('Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.'));
    expect(isDisabled(getButton('El viaje es demasiado largo'))).toBe(true);

    await act(async () => { useRideStore.getState().removeWaypoint(0); });
    await waitFor(() => expect(document.querySelector('[data-testid="fare-problem"]')).toBeNull());
    await waitFor(() => expect(isDisabled(getButton(/^Solicitar viaje/))).toBe(false));
  }, 30000);

  it('says it in English with the app in English', async () => {
    await chooseHotelNacional();
    await act(async () => { await i18n.changeLanguage('en'); });
    await act(async () => { useRideStore.getState().setDropoff('Varadero', VARADERO); });
    await waitFor(() => expect(document.querySelector('[data-testid="fare-problem"]')?.textContent)
      .toBe('This trip is over 50 km, the longest we do. Change the pickup or the destination.'));
    expect(isDisabled(getButton('The trip is too long'))).toBe(true);
    expect(queryAllButtons('Retry')).toHaveLength(0);
    expect(screenText()).not.toContain('exceeds maximum');
  }, 30000);
});
