// ============================================================
// TG-8 delivery 2: on the booking screen the Mapbox logo and the "i" sit above
// whatever covers the map now, as the screen measured it (cross-review
// tg8-map-attribution round 1: TG8-03, TG8-04).
//
// RideMapView runs for real; @rnmapbox/maps is a stand-in that keeps the
// ornament props and the camera it was given. jsdom has no layout: each view's
// place is said with layoutView().
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ExpoLocation from 'expo-location';
import { act, createElement, type ReactNode } from 'react';
import { getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeLayout, layoutView } from '@tricigo/screen-test/layout';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_MARGIN } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

installFakeLayout();

const mapbox = vi.hoisted(() => ({
  ornaments: [] as Array<{ logoPosition?: { bottom: number; left: number }; attributionPosition?: { bottom: number; left: number } }>,
  cameras: [] as Record<string, unknown>[],
}));

vi.mock('@/lib/mapbox', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const Nothing = () => null;
  const parts: Record<string, unknown> = {
    MapView: ({ children, logoPosition, attributionPosition }: {
      children?: ReactNode;
      logoPosition?: { bottom: number; left: number };
      attributionPosition?: { bottom: number; left: number };
    }) => {
      mapbox.ornaments.push({ logoPosition, attributionPosition });
      return createElement('div', null, children);
    },
    Camera: (props: Record<string, unknown>) => { mapbox.cameras.push(props); return null; },
    StyleURL: {},
  };
  const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });
  return { ...original, getMapboxGL: () => MapboxGL, ensureMapboxToken: () => undefined };
});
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
/** Vehicles whose pricing config the server fails to read. */
let failing: Set<string>;
/** Vehicles whose pricing config the server has not answered yet. */
let held: Map<string, Promise<void>>;

beforeEach(async () => {
  held = new Map();
  failing = new Set();
  mapbox.ornaments.length = 0;
  mapbox.cameras.length = 0;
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
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min }]
      : []);
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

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


const MAP_H = 800;
/** The strip the logo and the "i" take, measured up from the map's bottom. */
function strip() {
  const last = mapbox.ornaments.at(-1)!;
  return { bottom: last.logoPosition!.bottom, top: last.logoPosition!.bottom + MAP_ORNAMENT_HEIGHT };
}
const sheet = () => document.querySelector('[data-testid="booking-sheet"]')!;
const root = () => (sheet() ?? document.querySelector('[data-testid="pickup-panel"]'))!.parentElement!;
async function layout(el: Element, y: number, height: number) {
  await act(async () => { await layoutView(el, { y, height }); });
}

describe('booking map: the logo and the "i" sit above what covers the map (TG-8)', () => {
  it('above the pickup panel when there is no pickup, while the camera holds (TG8-03)', async () => {
    setLocationPermission('denied');
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');
    const panel = await waitFor(() => {
      const el = document.querySelector('[data-testid="pickup-panel"]');
      if (!el) throw new Error('no pickup panel');
      return el;
    });
    await layout(panel.parentElement!, 0, MAP_H);
    // A 200 pt panel on an 800 pt screen; then a short 568 pt screen with a 284 pt one.
    await layout(panel, 600, 200);
    expect(strip().bottom).toBe(200 + MAP_ORNAMENT_MARGIN);
    await layout(panel.parentElement!, 0, 568);
    await layout(panel, 284, 284);
    expect(strip().bottom).toBe(284 + MAP_ORNAMENT_MARGIN);
  }, 30000);

  it('above the sheet and its distance label, following the sheet, camera unmoved (TG8-03, TG8-04)', async () => {
    setLocationPermission('granted');
    await chooseHotelNacional();
    await waitFor(() => { if (!sheet()) throw new Error('no sheet'); });
    await layout(root(), 0, MAP_H);
    await layout(sheet(), 500, 300);
    const pill = await waitFor(() => {
      const el = document.querySelector('[data-testid="route-pill"]');
      if (!el) throw new Error('no distance label');
      return el;
    });
    // The label sits 8 pt above the sheet; with enlarged text it is 40 pt tall.
    await layout(pill, 500 - 8 - 40, 40);
    const s = strip();
    const pillBand = { bottom: MAP_H - (500 - 8), top: MAP_H - (500 - 8 - 40) };
    expect(s.bottom).toBe(MAP_H - (500 - 8 - 40) + MAP_ORNAMENT_MARGIN);
    expect(s.bottom >= pillBand.top || s.top <= pillBand.bottom).toBe(true);

    // The keyboard lifts the sheet to 510 pt (top at 290). The ornaments follow;
    // the camera's framing is the screen's business and does not move for them.
    const camerasBefore = mapbox.cameras.length;
    const lastCamera = JSON.stringify(mapbox.cameras.at(-1));
    await layout(sheet(), 290, 510);
    await layout(pill, 290 - 8 - 40, 40);
    expect(strip().bottom).toBe(MAP_H - (290 - 8 - 40) + MAP_ORNAMENT_MARGIN);
    expect(mapbox.cameras.length).toBeGreaterThanOrEqual(camerasBefore);
    expect(JSON.stringify(mapbox.cameras.at(-1))).toBe(lastCamera);
  }, 30000);

  it.each([[640, 296], [720, 300], [800, 300]])('under the address card on a %d pt screen with a %d pt keyboard (TG8-03)', async (mapH, keyboard) => {
    setLocationPermission('granted');
    await chooseHotelNacional();
    await waitFor(() => { if (!sheet()) throw new Error('no sheet'); });
    await layout(root(), 0, mapH);
    const topBar = document.querySelector('[data-testid="booking-top-bar"]')!;
    // The address card: 24 pt inset + 8, 56 pt tall (bottom at 88).
    await layout(topBar, 32, 56);
    await layout(sheet(), mapH - 300, 300);
    const pill = await waitFor(() => {
      const el = document.querySelector('[data-testid="route-pill"]');
      if (!el) throw new Error('no distance label');
      return el;
    });
    await layout(pill, mapH - 300 - 8 - 28, 28);
    // The keyboard lifts the sheet to 24 pt from the card: no room for the label.
    await layout(sheet(), 88 + 24, mapH - 88 - 24);
    expect(document.querySelector('[data-testid="route-pill"]')).toBeNull();
    const s = strip();
    expect(s.bottom).toBeGreaterThanOrEqual(0);
    expect(mapH - s.top).toBeGreaterThanOrEqual(88);
    // The keyboard closes: the label comes back and the ornaments go over the sheet again.
    await layout(sheet(), mapH - 300, 300);
    const back = await waitFor(() => {
      const el = document.querySelector('[data-testid="route-pill"]');
      if (!el) throw new Error('no distance label');
      return el;
    });
    await layout(back, mapH - 300 - 8 - 28, 28);
    expect(strip().bottom).toBe(300 + 8 + 28 + MAP_ORNAMENT_MARGIN);
  }, 30000);
});

// TG-8 cycle 3 (cross-review tg8-map-attribution-c3): room for the content first, then
// the strip; when both do not fit, master's sheet.
describe('booking map: the sheets keep room for their content (TG8-C3-01, C3-03)', () => {
  const maxHeightOf = (el: Element) => getComputedStyle(el as HTMLElement).maxHeight;

  it('C3-03: the pickup panel under a card to 240 on a 480 pt screen is capped to the strip and scrolls', async () => {
    setLocationPermission('denied');
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');
    const panel = await waitFor(() => {
      const el = document.querySelector('[data-testid="pickup-panel"]');
      if (!el) throw new Error('no pickup panel');
      return el;
    });
    await layout(panel.parentElement!, 0, 480);
    await layout(document.querySelector('[data-testid="booking-top-bar"]')!, 32, 208);
    // Large text: the panel is 267 pt, its list 231 (paddings 20 + 16).
    await layout(panel, 213, 267);
    await layout(document.querySelector('[data-testid="pickup-panel-list"]')!, 233, 231);
    expect(maxHeightOf(panel)).toBe(`${480 - 240 - 44}px`);
    // Both actions are inside the list that scrolls.
    const list = document.querySelector('[data-testid="pickup-panel-list"]')!;
    expect(list.textContent).toContain('Buscar la recogida');
    expect(list.textContent).toContain('Elegir en el mapa');
    // At its cap the ornaments sit in the strip, under the card and over the panel.
    await layout(panel, 480 - 196, 196);
    const s = strip();
    expect(s.bottom).toBe(196 + MAP_ORNAMENT_MARGIN);
    expect(480 - s.top).toBeGreaterThanOrEqual(240);
  }, 30000);

  it('C3-01: three stops push the card to 414 on a 480 pt screen; the sheet keeps master’s half', async () => {
    setLocationPermission('granted');
    await chooseHotelNacional();
    await waitFor(() => { if (!sheet()) throw new Error('no sheet'); });
    await layout(root(), 0, 480);
    await layout(document.querySelector('[data-testid="booking-top-bar"]')!, 32, 382);
    await layout(sheet(), 240, 240);
    await layout(document.querySelector('[data-testid="booking-sheet-list"]')!, 264, 120);
    expect(maxHeightOf(sheet())).toBe('240px');
  }, 30000);

  it('a card to 120 on an 800 pt screen: the sheet is capped under the strip', async () => {
    setLocationPermission('granted');
    await chooseHotelNacional();
    await waitFor(() => { if (!sheet()) throw new Error('no sheet'); });
    await layout(root(), 0, MAP_H);
    await layout(document.querySelector('[data-testid="booking-top-bar"]')!, 32, 88);
    await layout(sheet(), 400, 400);
    await layout(document.querySelector('[data-testid="booking-sheet-list"]')!, 424, 280);
    expect(maxHeightOf(sheet())).toBe('400px');
  }, 30000);
});
