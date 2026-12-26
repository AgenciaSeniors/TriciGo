// ============================================================
// TG-83, on the rider's home screen (app/(tabs)/index.tsx).
//
// 1. The "¿Volver a …?" card. The last ride went from El Capitolio to
//    Calle 23 y 12. Standing at 23 y 12 the card used to offer "¿Volver a
//    Calle 23 y 12?", a trip of a few metres with no price. Now it offers the
//    way back to El Capitolio; away from 23 y 12 it still offers 23 y 12.
// 2. A trip too short to price says so: "La recogida y el destino están muy
//    cerca", with no stale prices on the vehicles, instead of "No pudimos
//    calcular la tarifa" next to cards without a price.
//
// Everything below the screen is real (stores, useRide, rideService, the
// estimate), against a fake backend over HTTP. Only the Mapbox map is left out.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { getButton, getByText, isDisabled, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { setThemeMode } from '@/stores/theme.store';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { contrast, over, parseColour } from './colour';
import { blend, toHex } from '../../__tests__/contrast';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
// The road route comes from Mapbox/OSRM, which a screen test cannot reach. A
// straight line between the two points stands in for it, so the route pill
// ("0.0 km · ~1 min" in the report) has a distance to show.
vi.mock('@/hooks/useRoutePolyline', async () => {
  const { haversineDistance } = await import('@tricigo/utils');
  type P = { latitude: number; longitude: number } | null | undefined;
  return {
    useRoutePolyline: (a: P, b: P) =>
      a && b
        ? { coordinates: [a, b], distanceM: haversineDistance(a, b), durationS: 60 }
        : { coordinates: null, distanceM: null, durationS: null },
  };
});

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

const TRICICLO_CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'triciclo_basico',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const CORNER_23_12 = { latitude: 23.1384, longitude: -82.3978 };
// A few metres from the corner: where the rider stands in the report.
const AT_THE_CORNER = { latitude: 23.13845, longitude: -82.39775 };
// The Plaza de la Revolución: far from both ends of the last ride.
const PLAZA = { latitude: 23.1225, longitude: -82.3848 };

// The last completed ride, as the rides table returns it (the coordinates come
// from the generated pickup_lat/… columns).
const LAST_RIDE = {
  id: '44444444-4444-4444-8444-444444444444',
  customer_id: RIDER.id,
  status: 'completed',
  service_type: 'triciclo_basico',
  ride_mode: 'passenger',
  payment_method: 'cash',
  pickup_address: 'El Capitolio, Prado',
  pickup_lat: CAPITOLIO.latitude,
  pickup_lng: CAPITOLIO.longitude,
  dropoff_address: 'Calle 23 y 12, Vedado',
  dropoff_lat: CORNER_23_12.latitude,
  dropoff_lng: CORNER_23_12.longitude,
  dropoff_notes: null,
  estimated_fare_cup: 1500,
  created_at: '2026-12-06T15:00:00.000Z',
};

// The screen-test stub of expo-location (packages/screen-test/src/stubs) adds
// setFakeLocation; the real module's types do not have it.
const setFakeLocation = (Location as unknown as { setFakeLocation(latitude: number, longitude: number): void }).setFakeLocation;

let backend: FakeSupabase;

function isLastRideQuery(req: FakeRequest): boolean {
  const path = decodeURIComponent(req.path);
  return req.method === 'GET' && path.startsWith('/rest/v1/rides') && path.includes('status=in.(completed)');
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => (isLastRideQuery(req) ? restRowsResponse(req, [LAST_RIDE]) : emptyRestResponse(req)));

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // Seen before: the first time, the hint about moving a pin is in the place of the distance (TG-8).
  await AsyncStorage.setItem('@tricigo/drag_hint_seen', '1');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** The home, once the last ride has loaded. */
async function openHome() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await waitFor(() => expect(backend.requests.some(isLastRideQuery)).toBe(true));
}

describe('"¿Volver a …?" on the home (TG-83)', () => {
  it('standing at the last destination, offers the way back to where that ride began', async () => {
    setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
    await openHome();

    await waitFor(() => getButton('Volver a El Capitolio, Prado'));
    expect(screenText()).toContain('El Capitolio, Prado?');
    expect(screenText()).not.toContain('Calle 23 y 12, Vedado?');
    expect(queryAllButtons('Volver a Calle 23 y 12, Vedado')).toHaveLength(0);
  }, 30000);

  it('the card books the way back: El Capitolio as the destination, with a price', async () => {
    setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
    await openHome();

    await press(await waitFor(() => getButton('Volver a El Capitolio, Prado')));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('selecting'));

    const { draft } = useRideStore.getState();
    expect(draft.dropoff?.address).toBe('El Capitolio, Prado');
    expect(draft.dropoff?.location).toEqual(CAPITOLIO);
    // The trip is long enough to price: no "muy cerca", a price on the button.
    await waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP$/));
    expect(screenText()).not.toContain(tr('ride.too_close_cta', { ns: 'rider' }));
    // The route pill is there for a trip that can be priced.
    expect(screenText()).toMatch(/\d+\.\d km · ~\d+ min/);
    const pill = getByText(/\d+\.\d km · ~\d+ min/);
    const ink = toHex(getComputedStyle(pill).color);
    const fill = toHex(getComputedStyle(pill.parentElement!).backgroundColor);
    expect(contrast(ink, fill)).toBeGreaterThanOrEqual(4.5);
  }, 30000);

  it('away from the last destination, still offers it', async () => {
    setFakeLocation(PLAZA.latitude, PLAZA.longitude);
    await openHome();

    await waitFor(() => getButton('Volver a Calle 23 y 12, Vedado'));
    expect(screenText()).toContain('Calle 23 y 12, Vedado?');
    expect(screenText()).not.toContain('El Capitolio, Prado?');
  }, 30000);
});

describe('"¿Volver a …?" with an address of before TG-105', () => {
  it('shows it clean and sends what the server resolves, for either end of the last ride', async () => {
    const BARACOA = { latitude: 20.35, longitude: -74.5 };
    const MAGUANA = { latitude: 20.39, longitude: -74.55 };
    backend.onPath('/rest/v1/rides', (req) => (isLastRideQuery(req) ? restRowsResponse(req, [{
      ...LAST_RIDE,
      pickup_address: '4JG2+X45, El Jamal, Cuba', pickup_lat: MAGUANA.latitude, pickup_lng: MAGUANA.longitude,
      dropoff_address: '4JG2+X46, Baracoa, Cuba', dropoff_lat: BARACOA.latitude, dropoff_lng: BARACOA.longitude,
    }]) : emptyRestResponse(req)));
    for (const [here, shown, sent, point] of [
      [PLAZA, 'Baracoa', 'Cerca de Baracoa', BARACOA],
      [BARACOA, 'El Jamal', 'Cerca de El Jamal', MAGUANA],
    ] as const) {
      useRideStore.getState().resetAll();
      setFakeLocation(here.latitude, here.longitude);
      const screen = await renderScreen(HomeScreen);
      const card = await waitFor(() => getButton(`Volver a ${shown}`), 8000);
      expect(screenText()).toContain(`${shown}?`);
      expect(screenText()).not.toContain('4JG2');
      await press(card);
      await waitFor(() => expect(useRideStore.getState().flowStep).toBe('selecting'));
      expect(useRideStore.getState().draft.dropoff).toMatchObject({ address: sent, location: point });
      await screen.unmount();
    }
  }, 30000);
});

describe('a trip too short to price says so (TG-83)', () => {
  it('pickup and destination a few metres apart: "La recogida y el destino están muy cerca"', async () => {
    setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
    const store = useRideStore.getState();
    store.setPickup('Calle 23 esq. 12, Vedado', AT_THE_CORNER);
    store.setDropoff('Calle 23 y 12, Vedado', CORNER_23_12);
    store.setFlowStep('selecting');
    await renderScreen(HomeScreen);

    const cta = await waitFor(() => getButton(tr('ride.too_close_cta', { ns: 'rider' })));
    expect(tr('ride.too_close_cta', { ns: 'rider' })).toBe('La recogida y el destino están muy cerca');
    expect(isDisabled(cta)).toBe(true);
    expect(screenText()).toContain('Para ver los precios, elige un destino a más de 200 m de la recogida.');
    expect(screenText()).not.toContain(tr('ride.no_price', { ns: 'rider' }));
    // No route pill for a trip that cannot be priced.
    expect(screenText()).not.toMatch(/\d+\.\d km · ~\d+ min/);
  }, 30000);

  it('moving the destination next to the pickup drops the prices of the previous trip', async () => {
    setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
    const store = useRideStore.getState();
    store.setPickup('Calle 23 esq. 12, Vedado', AT_THE_CORNER);
    store.setDropoff('El Capitolio, Prado', CAPITOLIO);
    store.setFlowStep('selecting');
    await renderScreen(HomeScreen);
    const priced = await waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP$/));
    const price = /· ([\d,]+ CUP)$/.exec(priced.getAttribute('aria-label') ?? '')![1]!;
    const previousPrices = useRideStore.getState().allFareEstimates;
    expect(previousPrices).not.toBeNull();

    useRideStore.getState().setDropoff('Calle 23 y 12, Vedado', CORNER_23_12);
    await waitFor(() => getButton(tr('ride.too_close_cta', { ns: 'rider' })));

    // Neither the button nor the vehicle cards keep the old price.
    expect(queryAllButtons(/^Solicitar viaje/)).toHaveLength(0);
    expect(screenText()).not.toContain(price);
    expect(useRideStore.getState().allFareEstimates).toBeNull();

    // A late answer for the previous trip lands after the clear: still no price.
    await act(async () => {
      useRideStore.setState({ allFareEstimates: previousPrices });
    });
    expect(getButton(tr('ride.too_close_cta', { ns: 'rider' }))).toBeTruthy();
    expect(screenText()).not.toContain(price);
  }, 30000);
});

// TG-100 (plan #1956): the small grey lines of the return card and of the
// partner card, and the partner discount on the orange pill, read at 4.5:1 or
// more in both themes. The partner card fades to 0.92 while pressed: that is
// measured too, as the group drawn over the home paper.
describe('home cards: contrast in both themes (TG-100)', () => {
  const PARTNER = {
    id: 'demo', name: 'Demo', discount_percent: 12, distance_m: 640,
    ...CAPITOLIO, tagline: 'Test offer', municipality: 'Centro', category: 'restaurant', photo_url: null,
  };

  afterEach(() => {
    setThemeMode('system');
  });

  /** The text's drawn colour and the first opaque background behind it. */
  function measured(label: string) {
    const el = getByText(label);
    let bg = '';
    for (let node: HTMLElement | null = el; node && !bg; node = node.parentElement) {
      const c = getComputedStyle(node).backgroundColor;
      if (c && parseColour(c)[3] === 1) bg = c;
    }
    if (!bg) throw new Error(`no background behind «${label}»`);
    return { ink: over(getComputedStyle(el).color, bg), bg };
  }

  it.each(['light', 'dark'] as const)('%s theme', async (mode) => {
    setThemeMode(mode);
    const tokens = mode === 'dark' ? cubanDark : cubanLight;
    backend.onPath('/rest/v1/rpc/get_nearby_partner_places', () => json([PARTNER]));
    setFakeLocation(AT_THE_CORNER.latitude, AT_THE_CORNER.longitude);
    await openHome();
    const back = await waitFor(() => getButton('Volver a El Capitolio, Prado'));
    await waitFor(() => getByText('Test offer'));

    for (const label of ['¿Volver a', 'Test offer', 'CENTRO · 0.6 KM', '-12% EN TU VIAJE']) {
      const { ink, bg } = measured(label);
      expect(contrast(ink, bg), `${mode} «${label}» ${ink} on ${bg}`).toBeGreaterThanOrEqual(4.5);
      if (label !== '¿Volver a') {
        const pressed = (c: string) => blend(toHex(c), 0.92, tokens.bg.paper);
        expect(contrast(pressed(ink), pressed(bg)), `${mode} pressed «${label}»`).toBeGreaterThanOrEqual(4.5);
      }
    }

    // The button keeps its name and still books the way back.
    expect(back.getAttribute('aria-label')).toBe('Volver a El Capitolio, Prado');
  }, 30000);
});
