// ============================================================
// The booking map: the Mapbox logo and the "i" go between the card with the addresses and what is at
// the bottom (the vehicles, or the panel that asks for the pickup), as each really is (TG-8).
//
// RideMapView runs for real over the stand-in of ./mapStandIn. jsdom has no layout: each view is told
// its place with layOut(). The sizes over a table of phones are in lib/__tests__/logoStrip.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ExpoLocation from 'expo-location';
import { getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN, MAP_ORNAMENT_STRIP } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { layOut, mapStandIn, resetMapStandIn } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/components/ConfirmLocationScreen', () => ({
  ConfirmLocationScreen: ({ mode }: { mode: string }) => `picker:${mode}`,
}));

import HomeScreen from '../../../app/(tabs)/index';

const { setLocationPermission } = ExpoLocation as unknown as {
  setLocationPermission: (status: 'granted' | 'denied') => void;
};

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

// Flat prices: the fare is the minimum, so each vehicle has its own number.
const MIN_FARE: Record<string, number> = {
  triciclo_basico: 1250,
  moto_standard: 580,
  auto_standard: 1450,
  auto_confort: 1885,
  mensajeria: 700,
};

// What the server's place search answers (search_pois_smart).
const PLACES = [
  { id: 1, name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1375, longitude: -82.3964 },
  { id: 2, name: 'Capitolio', address: 'Paseo del Prado, Centro Habana', latitude: 23.1352, longitude: -82.3599 },
];

let backend: FakeSupabase;

beforeEach(async () => {
  resetMapStandIn();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/search_pois_smart', (req) =>
    json(PLACES.filter((p) => JSON.stringify(req.body).includes(p.name))
      .map((p) => ({ ...p, display_name: p.name, category: 'landmark', tricigo_category: 'landmark', distance_m: null }))));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    const min = MIN_FARE[slug];
    return restRowsResponse(req, min
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min }]
      : []);
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem('@tricigo/drag_hint_seen', '1');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => vi.restoreAllMocks());

async function pickPlace(field: string, place: string) {
  await waitFor(() => getField(field));
  await typeInto(getField(field), place);
  await press(await waitFor(() => getByText(place)));
}

async function openDestinationSearch() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
}

/** With a location, the search offers it under "Lugares populares". */
async function chooseHotelNacional() {
  await openDestinationSearch();
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
}

const at = (id: string) => document.querySelector(`[data-testid="${id}"]`);
const find = (id: string) => waitFor(() => {
  const el = at(id);
  if (!el) throw new Error(`no ${id}`);
  return el;
});
const place = (el: Element | null, y: number, height: number) => layOut(el, { width: 360, height, y });

/** Where the logo and the "i" are, from the top of a map of `h`. */
function logo(h: number) {
  const { bottom } = mapStandIn.mapProps.logoPosition as { bottom: number };
  expect(mapStandIn.mapProps).toMatchObject({ logoEnabled: true, attributionEnabled: true, attributionPosition: { bottom } });
  return { top: h - bottom - MAP_ORNAMENT_HEIGHT, bottom: h - bottom };
}
const maxHeight = (el: Element) => getComputedStyle(el).maxHeight;

/** The booking with both ends, on a phone of `h` points with the addresses down to `cardEnds`. */
async function bookingOn(h: number, cardEnds: number) {
  setLocationPermission('granted');
  await chooseHotelNacional();
  const sheet = await find('booking-sheet');
  await place(sheet.parentElement, 0, h);
  await place(at('address-bar'), 32, cardEnds - 32);
  return sheet;
}

/** The hint goes by itself after seven seconds, which a slow machine can spend before the test looks: here it goes when it is told. */
function holdHint() {
  const later = globalThis.setTimeout;
  const held: (() => void)[] = [];
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) =>
    (ms === 7000 ? held.push(run) : later(run, ms))) as unknown as typeof setTimeout);
  return () => act(async () => { for (const run of held) run(); });
}

describe('with both ends chosen', { timeout: 30_000 }, () => {
  it('they are over the distance, which is over the sheet, and follow the sheet while the camera holds', async () => {
    const sheet = await bookingOn(800, 150);
    await place(sheet, 440, 360);
    const distance = await find('route-distance');
    // Bigger letters: 40 points tall instead of 28.
    await place(distance, 440 - 8 - 40, 40);
    expect(logo(800).bottom).toBe(440 - 8 - 40 - MAP_ORNAMENT_MARGIN);

    const framed = JSON.stringify(mapStandIn.cameras.at(-1)!.bounds);
    await place(sheet, 436, 364);
    expect(logo(800).bottom).toBe(436 - 8 - 40 - MAP_ORNAMENT_MARGIN);
    expect(JSON.stringify(mapStandIn.cameras.at(-1)!.bounds)).toBe(framed);
  });

  it('the distance leaves when it is what covers them, and comes back', async () => {
    const sheet = await bookingOn(640, 304);
    await place(sheet, 440, 200);
    await find('route-distance');
    await place(sheet, 304 + MAP_ORNAMENT_STRIP, 640 - 304 - MAP_ORNAMENT_STRIP);
    expect(at('route-distance')).toBeNull();
    const { top, bottom } = logo(640);
    expect(top).toBeGreaterThanOrEqual(304);
    expect(bottom).toBeLessThanOrEqual(304 + MAP_ORNAMENT_STRIP);

    await place(at('address-bar'), 32, 100);
    await find('route-distance');
  });

  it('they are over the hint about moving a pin, that takes the place of the distance once', async () => {
    await AsyncStorage.removeItem('@tricigo/drag_hint_seen');
    holdHint();
    const sheet = await bookingOn(800, 150);
    await place(sheet, 440, 360);
    await place(await find('drag-hint'), 440 - 8 - 32, 32);
    expect(logo(800).bottom).toBe(440 - 8 - 32 - MAP_ORNAMENT_MARGIN);
  });

  it('a hint of two lines that did not fit does not take the distance with it', async () => {
    await AsyncStorage.removeItem('@tricigo/drag_hint_seen');
    const takeHintAway = holdHint();
    const sheet = await bookingOn(700, 332);
    await place(sheet, 440, 260);
    await place(await find('drag-hint'), 440 - 8 - 78, 78);
    expect([at('drag-hint'), at('route-distance')]).toEqual([null, null]);
    await takeHintAway();
    await find('route-distance');
  });

  it('three stops on a phone of 568: the sheet leaves them their strip', async () => {
    const sheet = await bookingOn(568, 304);
    // It was 240, which left them 24 points.
    expect(maxHeight(sheet)).toBe(`${568 - 304 - MAP_ORNAMENT_STRIP}px`);
  });

  it('with no room for the vehicles and for them the sheet is what it was, and they stay on the map', async () => {
    const sheet = await bookingOn(480, 414);
    expect(maxHeight(sheet)).toBe('240px');
    await place(sheet, 240, 240);
    const { top, bottom } = logo(480);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeLessThanOrEqual(480);
  });
});

describe('with no pickup', { timeout: 30_000 }, () => {
  async function panelOn(h: number, cardEnds: number) {
    setLocationPermission('denied');
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');
    const panel = await find('pickup-panel');
    await place(panel.parentElement, 0, h);
    await place(at('address-bar'), 32, cardEnds - 32);
    return panel;
  }

  it('they are over the panel that asks for it', async () => {
    const panel = await panelOn(800, 150);
    await place(panel, 560, 240);
    expect(logo(800).bottom).toBe(560 - MAP_ORNAMENT_MARGIN);
  });

  it('on a short phone the panel stops under them, and both of its buttons are in what scrolls', async () => {
    const panel = await panelOn(480, 240);
    expect(maxHeight(panel)).toBe(`${480 - 240 - MAP_ORNAMENT_STRIP}px`);
    const list = at('pickup-panel-list')!;
    expect(list.textContent).toContain('Buscar la recogida');
    expect(list.textContent).toContain('Elegir en el mapa');
    expect(getComputedStyle(list).overflowY).toBe('auto');
    await place(panel, 240 + MAP_ORNAMENT_STRIP, 480 - 240 - MAP_ORNAMENT_STRIP);
    const { top, bottom } = logo(480);
    expect(top).toBeGreaterThanOrEqual(240);
    expect(bottom).toBeLessThanOrEqual(240 + MAP_ORNAMENT_STRIP);
  });
});
