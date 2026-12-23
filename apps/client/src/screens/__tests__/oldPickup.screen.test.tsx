// ============================================================
// TG-355: "Solicitar" never sends a car to an old GPS position without asking.
//
// The home reads the position once, when it mounts, with whatever the phone knew last, and that
// becomes the pickup. A rider who opened the app at El Capitolio and books from Miramar was offered
// El Capitolio, with no warning. Eduardo's option A: the tap on "Solicitar" opens the map on that
// pickup, the rider confirms it, and nothing replaces it by itself.
//
// The home, the store, useRide and the confirmation map run for real, against a fake backend and a
// fake phone. Only Mapbox is a stand-in: a map with a centre the test can move.
// ============================================================

import { act, type ReactNode } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

type Point = { latitude: number; longitude: number };
type Fix = { coords: Point & { accuracy: number }; timestamp: number };

const map = vi.hoisted(() => ({
  center: null as [number, number] | null,
  idle: undefined as undefined | (() => void),
  dragPickup: undefined as undefined | ((lng: number, lat: number) => void),
}));

vi.mock('@/components/RideMapView', () => ({
  RideMapView: ({ onPickupDragEnd }: { onPickupDragEnd?: (lng: number, lat: number) => void }) => {
    map.dragPickup = onPickupDragEnd;
    return null;
  },
  default: () => null,
}));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/lib/mapbox', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const { createElement, forwardRef, useEffect, useImperativeHandle } = await import('react');
  const Nothing = () => null;
  const parts: Record<string, unknown> = {
    MapView: forwardRef(function MapView(props: { children?: ReactNode; onMapIdle?: () => void }, ref) {
      useImperativeHandle(ref, () => ({
        getCenter: async () => map.center,
        queryRenderedFeaturesInRect: async () => ({ features: [] }),
      }));
      map.idle = props.onMapIdle;
      return createElement('div', { 'data-testid': 'pin-map' }, props.children);
    }),
    Camera: forwardRef(function Camera(props: { defaultSettings?: { centerCoordinate: [number, number] } }, ref) {
      useImperativeHandle(ref, () => ({
        setCamera: ({ centerCoordinate }: { centerCoordinate: [number, number] }) => {
          map.center = centerCoordinate;
          map.idle?.();
        },
      }));
      useEffect(() => { map.center = props.defaultSettings?.centerCoordinate ?? null; }, []);
      return null;
    }),
  };
  return {
    ...original,
    ensureMapboxToken: () => undefined,
    getMapboxGL: () => new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) }),
  };
});

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba',
  role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const REQUEST = 'Solicitar viaje Triciclo · 1,250 CUP';
const QUESTION = 'Puede que ya no estés aquí: confirma el punto de recogida';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
/** 90 m from CAPITOLIO: the same place for whoever is waiting for a car. */
const ACROSS_THE_STREET = { latitude: 23.1360, longitude: -82.3597 };
/** 8 km away. */
const MIRAMAR = { latitude: 23.1120, longitude: -82.4320 };

const fix = (point: Point, ageMs = 0): Fix => ({ coords: { ...point, accuracy: 10 }, timestamp: Date.now() - ageMs });
const never = () => new Promise<never>(() => undefined);

/** What the phone answers. `last` is the OS cache, `now` a new measurement. */
const phone = {
  last: null as Fix | null,
  now: (): Promise<Fix> => never(),
};

let backend: FakeSupabase;

beforeEach(async () => {
  map.center = null;
  map.idle = undefined;
  map.dragPickup = undefined;
  phone.last = null;
  phone.now = never;
  vi.mocked(Location.getLastKnownPositionAsync).mockImplementation((async (options?: { maxAge?: number }) => {
    const { last } = phone;
    return last && Date.now() - last.timestamp <= (options?.maxAge ?? Infinity) ? last : null;
  }) as never);
  vi.mocked(Location.getCurrentPositionAsync).mockImplementation((() => phone.now()) as never);
  vi.mocked(Location.watchPositionAsync).mockImplementation((async (_options: unknown, onFix: (pos: Fix) => void) => {
    void phone.now().then(onFix, () => undefined);
    return { remove: () => undefined };
  }) as never);

  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{
    vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 40, max_height_cm: 40,
    accepted_categories: ['documentos'], available_count: 1,
  }]));
  backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => {
    const { p_code, p_fare_amount } = req.body as { p_code: string; p_fare_amount: number };
    return json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', code: p_code, type: 'percentage', discount_amount: Math.floor(p_fare_amount * 0.1) });
  });
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 1250, max_passengers: 4,
    }] : []);
  });
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const inserts = (): FakeRequest[] => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const draft = () => useRideStore.getState().draft;
const pickup = () => draft().pickup;
const sleep = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const mapIsOpen = () => document.querySelector('[data-testid="pin-map"]') !== null;

/** Home → search → Hotel Nacional → the price. */
async function book({ render = true, price = REQUEST as string | RegExp } = {}) {
  if (render) await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  // The pickup is on the home before the rider looks for the destination.
  await waitFor(() => expect(pickup()?.address).toContain('Prado'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton(price));
}

const request = async (name: string | RegExp = REQUEST) => press(await waitFor(() => getButton(name)));
const confirmOnMap = async () => press(getByText('Confirmar ubicación'));
const closeMap = async () => press(document.querySelector<HTMLElement>('[data-icon="Ionicons:arrow-back"]')!);

async function expectQuestion() {
  await waitFor(() => expect(screenText()).toContain(QUESTION));
  expect(mapIsOpen()).toBe(true);
  expect(inserts()).toHaveLength(0);
}

async function expectRequested(point: Point = CAPITOLIO) {
  await waitFor(() => expect(inserts()).toHaveLength(1));
  expect(screenText()).not.toContain(QUESTION);
  const { pickup_location } = inserts()[0]!.body as { pickup_location: string };
  expect(pickup_location).toContain(`${point.longitude} ${point.latitude}`);
}

/** The rider leaves the app and comes back to it. */
async function comeBackToTheApp(listeners: Array<(state: string) => void>) {
  await act(async () => { for (const listener of [...listeners]) listener('active'); });
}

describe('"Solicitar" with a pickup the app wrote', { timeout: 30_000 }, () => {
  it('the rider moved: the map opens on that pickup and nothing is requested', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(MIRAMAR);
    await book();
    await request();

    await expectQuestion();
    // On the pickup that was going to be sent, which nothing replaced.
    expect(map.center).toEqual([CAPITOLIO.longitude, CAPITOLIO.latitude]);
    expect(pickup()?.location).toEqual(CAPITOLIO);
  });

  it('no new reading: an old position alone is not enough', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
  });

  it('a recent reading of the same place: requested, no question', async () => {
    phone.last = fix(CAPITOLIO, 30_000);
    await book();
    await request();
    await expectRequested();
  });

  it('an old reading, and the phone is still there: requested, no question', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(ACROSS_THE_STREET);
    await book();
    await request();
    await expectRequested();
  });

  it('a pickup chosen in the search is never asked about', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(MIRAMAR);
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([{
      id: 2, name: 'Coppelia', display_name: 'Coppelia', address: 'Calle 23, Vedado', latitude: 23.1390, longitude: -82.3600,
      category: 'landmark', tricigo_category: 'landmark', distance_m: null,
    }]));
    await book();
    await press(getByText(pickup()!.address));
    await typeInto(await waitFor(() => getField('Punto de recogida')), 'Coppelia');
    await press(await waitFor(() => getByText('Coppelia')));
    await request();
    await expectRequested({ latitude: 23.1390, longitude: -82.36 });
  });

  it('a pickup pin the rider dragged is never asked about', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(MIRAMAR);
    await book();
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
      json([{ main_street: 'Zulueta', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
    await act(async () => { map.dragPickup!(-82.3610, 23.1370); });
    // Its street arrives later, and it would land in the next case.
    await waitFor(() => expect(pickup()?.address).toContain('Zulueta'));
    await request();
    await expectRequested({ latitude: 23.1370, longitude: -82.361 });
  });

  it('swapped with the destination: the pickup is the one the rider chose; swapped back, it asks', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(MIRAMAR);
    await book();
    const swap = () => press(getButton('Intercambiar recogida y destino'));
    await swap();
    await swap();
    await request();
    await expectQuestion();

    await closeMap();
    await waitFor(() => getButton(REQUEST));
    await swap();
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect((inserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Hotel Nacional');
  });

  it('two taps in a row open one map and request nothing', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    const button = getButton(REQUEST);
    await act(async () => { button.click(); button.click(); });
    await expectQuestion();
    await sleep(100);
    expect(inserts()).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid="pin-map"]')).toHaveLength(1);
  });
});

describe('the answer on the map', { timeout: 30_000 }, () => {
  it('confirmed: the next tap requests it, also after a late reading from another place', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    const answers: Array<(pos: Fix) => void> = [];
    phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
    await book();
    await request();
    await expectQuestion();
    const address = pickup()!.address;
    await confirmOnMap();
    await waitFor(() => getButton(REQUEST));
    // Confirming is not requesting.
    expect(inserts()).toHaveLength(0);

    await act(async () => { for (const answer of answers) answer(fix(MIRAMAR)); });
    await request();
    await expectRequested();
    expect((inserts()[0]!.body as { pickup_address: string }).pickup_address).toBe(address);
  });

  it('moved before confirming: the fare is asked again and the new point is sent', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    const quotes = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_zone_fare_minimums')).length;
    const before = quotes();
    map.center = [-82.3650, 23.1330];
    await act(async () => { map.idle!(); });
    await confirmOnMap();

    await waitFor(() => expect(pickup()?.location).toEqual({ latitude: 23.1330, longitude: -82.365 }));
    await waitFor(() => expect(quotes()).toBeGreaterThan(before));
    await request();
    await expectRequested({ latitude: 23.1330, longitude: -82.365 });
  });

  it('closed: nothing changes, and the next tap asks again', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    const before = pickup();
    await request();
    await expectQuestion();
    await closeMap();

    await waitFor(() => getButton(REQUEST));
    expect(pickup()).toEqual(before);
    expect(mapIsOpen()).toBe(false);
    await request();
    await expectQuestion();
  });

  it('confirmed, then the booking is discarded and made again with the same data: it asks again', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    await confirmOnMap();
    await waitFor(() => getButton(REQUEST));

    await press(getButton('Cerrar'));
    await book({ render: false });
    await request();
    await expectQuestion();
  });

  it('a confirmed point without an address is not replaced by the old reading', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    // Far from any street and place the app knows: the address is the coordinate itself.
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    const open: [number, number] = [-81.9000, 22.6500];
    map.center = open;
    await act(async () => { map.idle!(); });
    await press(await waitFor(() => getByText(/^Confirmar (ubicación|de todos modos)$/), 15_000));

    await waitFor(() => expect(mapIsOpen()).toBe(false), 15_000);
    await sleep(100);
    expect(pickup()?.location).toEqual({ latitude: open[1], longitude: open[0] });
  });

  it('keeps the promo code already applied, and sends its discount', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    const discounted = 'Solicitar viaje Triciclo · 1,125 CUP';
    await request(discounted);
    await expectQuestion();
    await confirmOnMap();

    await request(discounted);
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ promo_code_id: '44444444-4444-4444-8444-444444444444' });
  });

  it('"Centrar en mi ubicación" goes to where the phone is now, not to the old reading', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    phone.now = async () => fix(MIRAMAR);
    await press(document.querySelector<HTMLElement>('[data-icon="Ionicons:locate"]')!);
    await waitFor(() => expect(map.center).toEqual([MIRAMAR.longitude, MIRAMAR.latitude]));
  });
});

describe('what the app knows about where the phone is', { timeout: 30_000 }, () => {
  it('a slow answer that measured an older position does not replace a newer one', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    const answers: Array<(pos: Fix) => void> = [];
    phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
    await book();
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(2));
    const [first, ...later] = answers;
    await act(async () => { for (const answer of later) answer(fix(CAPITOLIO)); });
    await act(async () => { first!(fix(MIRAMAR, 1000)); });
    await request();
    await expectRequested();
  });

  it('reads it again when the app comes back to the front, and never asks for permission then', async () => {
    const listeners: Array<(state: string) => void> = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: () => { listeners.splice(listeners.indexOf(listener), 1); } };
    }) as never);
    phone.last = fix(CAPITOLIO, 1000);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    vi.mocked(Location.requestForegroundPermissionsAsync).mockClear();

    phone.last = null;
    phone.now = async () => fix(MIRAMAR);
    await comeBackToTheApp(listeners);
    await request();
    await expectQuestion();
    expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();
  });

  it('a phone whose clock is an hour ahead of the GPS is not asked every time', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectRequested();
  });

  it('with no position at first, the pickup still fills in by itself', async () => {
    let locate!: (pos: Fix) => void;
    const located = new Promise<Fix>((resolve) => { locate = resolve; });
    phone.now = () => located;
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([{
      id: 1, name: 'Hotel Nacional', display_name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1375, longitude: -82.3964,
      category: 'landmark', tricigo_category: 'landmark', distance_m: null,
    }]));
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await typeInto(await waitFor(() => getField('¿A dónde vas?')), 'Hotel Nacional');
    await press(await waitFor(() => getByText('Hotel Nacional')));
    await waitFor(() => expect(draft().dropoff?.address).toContain('Hotel Nacional'));
    expect(pickup()).toBeNull();

    await act(async () => { locate(fix(CAPITOLIO)); });
    await waitFor(() => getButton(REQUEST));
    // The app wrote it: like any other, it is asked about when it gets old.
    expect(pickup()?.automatic).toBe(true);
    await request();
    await expectRequested();
  });
});

describe('every kind of booking', { timeout: 30_000 }, () => {
  it('one tap on a recent place asks too', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await AsyncStorage.setItem('@tricigo/recent_addresses', JSON.stringify([
      { address: 'Calle 23 e/ L y M, Plaza de la Revolución', latitude: 23.1390, longitude: -82.3830, timestamp: Date.now() - HOUR },
    ]));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(pickup()?.address).toContain('Prado'));
    await press(await waitFor(() => getByText('Calle 23 e/ L y M, Plaza de la Revolución')));
    await request();
    await expectQuestion();
  });

  it('a ride for later asks too', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await act(async () => { useRideStore.getState().setScheduledAt(new Date(Date.now() + 3 * HOUR)); });
    await request(/^Programar Triciclo/);
    await expectQuestion();
  });

  it('a package asks too', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await press(getButton(/^Mensajería/));
    await waitFor(() => getByText('Datos del envío'));
    await press(getButton('Moto'));
    await typeInto(getField('Nombre'), 'Ana Pérez');
    await typeInto(getField('Teléfono del destinatario'), '+5355551234');
    await typeInto(getField('Descripción del paquete'), 'Un sobre con papeles');
    await request(/^Solicitar envío/);
    await expectQuestion();
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'))).toHaveLength(0);
  });

  it.each([
    ['es', QUESTION],
    ['en', 'You may no longer be here: confirm the pickup point'],
    ['pt', 'Talvez você não esteja mais aqui: confirme o ponto de embarque'],
  ])('asks in %s', async (language, sentence) => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    await act(async () => { await i18n.changeLanguage(language); });
    expect(screenText()).toContain(sentence);
  });
});
