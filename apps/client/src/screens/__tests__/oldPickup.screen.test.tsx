// ============================================================
// TG-355: "Solicitar" never sends a car to an old GPS position without asking.
//
// The home reads the position once, when it mounts, with whatever the phone knew last, and that
// becomes the pickup. A rider who opened the app at El Capitolio and books from Miramar was offered
// El Capitolio, with no warning. Eduardo's option A: the tap on "Solicitar" opens the map on that
// pickup, the rider confirms it, and nothing replaces it by itself.
//
// The home, the store, useRide and the confirmation map run for real, against a fake backend and a
// fake phone. Only Mapbox is a stand-in (./mapStandIn): it draws when the test says so.
// ============================================================

import { act } from 'react';
import { AccessibilityInfo, Animated, AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { cleanupScreens, getButton, getByText, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { finishStyle, mapStandIn, moveCamera, resetMapStandIn } from './mapStandIn';
import { useAuthStore } from '@/stores/auth.store';
import { themeStore } from '@/stores/theme.store';
import { promoResultOf, useRideStore } from '@/stores/ride.store';
import { useNotificationSetup } from '@/hooks/useNotifications';
import { useRideActions } from '@/hooks/useRide';
import { noteUnaskedFix, refreshLatestPosition } from '@/lib/latestPosition';
import HomeScreen from '../../../app/(tabs)/index';

type Point = { latitude: number; longitude: number };
type Fix = { coords: Point & { accuracy: number }; timestamp: number };

const map = vi.hoisted(() => ({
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
vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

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

/** The phone tells a view its size (onLayout). react-native-web makes one observer for the whole file. */
let tellSize: (el: Element) => void;
beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: (entries: Array<{ target: Element }>) => void) { tellSize = (target) => callback([{ target }]); }
    observe() { /* The test says when. */ }
    unobserve() { /* Nothing to stop. */ }
    disconnect() { /* Nothing to stop. */ }
  });
});
afterAll(() => { vi.unstubAllGlobals(); });

/** What the phone answers. `last` is the OS cache, `now` a new measurement. */
const phone = {
  last: null as Fix | null,
  now: (): Promise<Fix> => never(),
};

let backend: FakeSupabase;

beforeEach(async () => {
  resetMapStandIn();
  useRideStore.setState({ promoValidating: false }); // a test can leave its question without an answer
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
  // The Moto Deportiva has no price without its band (00856).
  backend.onPath('/rest/v1/pricing_rules', (req) => (req.path.includes('moto_deportiva')
    ? json([{ id: 'band', base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 1250 }])
    : emptyRestResponse(req)));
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
const pickupChosen = () => pickup()?.chosenFor === draft().bookingId;
const sleep = (ms: number) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const mapsOpen = () => document.querySelectorAll('[data-testid="picker-pin"]').length;
const mapIsOpen = () => mapsOpen() > 0;
/** Where the map opened. */
const openedAt = () => (mapStandIn.cameras.at(-1)!.defaultSettings as { centerCoordinate: [number, number] }).centerCoordinate;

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
const confirmButton = () => getButton(/^Confirmar (ubicación|de todos modos)$/);
/** The style is on the phone and the map can be seen. */
async function drawMap() {
  await finishStyle();
  await waitFor(() => expect(document.querySelector('[data-testid="map-veil"]')).toBeNull());
}
const confirmOnMap = async () => {
  await drawMap();
  await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
  await press(confirmButton());
};
/** The rider drags the map until this point is under the pin, and it stops there. */
async function dragTo(point: Point) {
  mapStandIn.center = [point.longitude, point.latitude];
  await moveCamera({ zoom: 17, center: mapStandIn.center });
  await act(async () => { (mapStandIn.mapProps.onMapIdle as () => void)(); });
}
const locate = async () => press(getButton('Centrar en mi ubicación'));
/** The first "Ajustar en el mapa": the pickup's. */
const openMapOfPickup = async () => press(document.querySelector<HTMLElement>('[aria-label="Ajustar en el mapa"]')!);
const closeMap = async () => press(document.querySelector<HTMLElement>('[data-icon="Ionicons:arrow-back"]')!);

/** The other way to choose the pickup: Coppelia, typed in the search. */
async function typePickup() {
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([{
    id: 2, name: 'Coppelia', display_name: 'Coppelia', address: 'Calle 23, Vedado', latitude: 23.1390, longitude: -82.3600,
    category: 'landmark', tricigo_category: 'landmark', distance_m: null,
  }]));
  await waitFor(() => getButton(REQUEST));
  await press(getByText(pickup()!.address));
  await typeInto(await waitFor(() => getField('Punto de recogida')), 'Coppelia');
  await press(await waitFor(() => getByText('Coppelia')));
}

/** From the home, with no position yet: Hotel Nacional, typed in the search. */
async function searchDestination() {
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([{
    id: 1, name: 'Hotel Nacional', display_name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1375, longitude: -82.3964,
    category: 'landmark', tricigo_category: 'landmark', distance_m: null,
  }]));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await typeInto(await waitFor(() => getField('¿A dónde vas?')), 'Hotel Nacional');
  await press(await waitFor(() => getByText('Hotel Nacional')));
}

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
    const said = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(MIRAMAR);
    await book();
    await request();

    await expectQuestion();
    expect(said.mock.calls).toEqual([[QUESTION]]);
    // On the pickup that was going to be sent, which nothing replaced.
    expect(openedAt()).toEqual([CAPITOLIO.longitude, CAPITOLIO.latitude]);
    expect(pickup()?.location).toEqual(CAPITOLIO);
  });

  it('no new reading: an old position alone is not enough', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
  });

  // Its age is told by a date, and the hour of a phone changes ("the clock of the phone changes", below).
  it('no new reading: the position the phone had stored is not enough either, whatever its date', async () => {
    phone.last = fix(CAPITOLIO, 30_000);
    await book();
    await request();
    await expectQuestion();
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
    await book();
    await typePickup();
    await request();
    await expectRequested({ latitude: 23.1390, longitude: -82.36 });
  });

  // Codex, twelfth review: giving the choice back after a refusal gave it back too when an earlier copy had been
  // saved (401, 408, 429), or when the refusal was of the request before. It is good for one request.
  it.each<[string, () => Response]>([
    ['the server', () => json({ code: 'P0001', message: 'city_not_active' }, { status: 400 })],
    ['something on the way, without saying why', () => json({ message: 'Too Many Requests' }, { status: 429 })],
  ])('refused by %s, the next tap asks about the pickup once more, and then it goes', async (_who, refusal) => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await typePickup();
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST' ? refusal() : emptyRestResponse(req));
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await waitFor(() => expect(useRideStore.getState().isLoading).toBe(false));
    expect(pickupChosen()).toBe(false);

    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    await sleep(1_200); // the button ignores a second tap for a second
    await request();
    await waitFor(() => expect(screenText()).toContain(QUESTION));
    expect(inserts()).toHaveLength(1);
    await confirmOnMap();
    await sleep(1_200);
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(2));
  });

  it('"Usar mi ubicación" is where the phone was: still there it is not asked about, somewhere else it is', async () => {
    phone.last = fix(MIRAMAR, HOUR);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    await press(getByText(pickup()!.address));
    await press(await waitFor(() => getByText('Usar mi ubicación')));
    await waitFor(() => expect(pickup()?.location).toEqual(CAPITOLIO));
    await waitFor(() => getButton(REQUEST));

    // The form stays open while the rider goes away: the phone says where they are now.
    const { noteLatestPosition } = useRideStore.getState();
    await act(async () => { noteLatestPosition({ ...MIRAMAR, askedAt: performance.now() }); });
    await request();
    await expectQuestion();
    await closeMap();
    await waitFor(() => getButton(REQUEST));
    await act(async () => { noteLatestPosition({ ...ACROSS_THE_STREET, askedAt: performance.now() }); });
    await request();
    await expectRequested();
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
    expect(mapsOpen()).toBe(1);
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
    await drawMap();
    await dragTo({ latitude: 23.1330, longitude: -82.365 });
    await press(confirmButton());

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
    const open = { latitude: 22.65, longitude: -81.9 };
    await drawMap();
    await dragTo(open);
    await press(confirmButton());

    await waitFor(() => expect(mapIsOpen()).toBe(false), 15_000);
    await sleep(100);
    expect(pickup()?.location).toEqual(open);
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
    await locate();
    await waitFor(() => expect(mapStandIn.setCamera.at(-1)).toMatchObject({ centerCoordinate: [MIRAMAR.longitude, MIRAMAR.latitude] }));
  });
});

// Codex, first round of TG-355: the four ways the first version could still send the wrong thing.
describe('the question cannot be answered blind', { timeout: 30_000 }, () => {
  const ask = async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
  };

  // "Confirmar" opens where the finger was tapping "Solicitar": a second tap answered for the rider.
  it('"Confirmar" is off until the map can be seen, and taps on it answer nothing', async () => {
    await ask();
    expect(isDisabled(confirmButton())).toBe(true);
    // An animation ends at once in the tests. This one takes its time, as on the phone.
    const fades: Array<() => void> = [];
    const timing = vi.spyOn(Animated, 'timing').mockImplementation(() => ({
      start: (done?: (result: { finished: boolean }) => void) => { fades.push(() => done?.({ finished: true })); },
      stop: () => undefined,
      reset: () => undefined,
    }) as never);
    await finishStyle();
    // The address is written and the style is there, under the veil that covers the map.
    await sleep(500);
    expect(document.querySelector('[data-testid="map-veil"]')).not.toBeNull();
    expect(isDisabled(confirmButton())).toBe(true);
    await act(async () => { confirmButton().click(); });
    await sleep(50);
    expect(mapIsOpen()).toBe(true);
    expect(pickupChosen()).toBe(false);

    await act(async () => { for (const end of fades) end(); });
    timing.mockRestore();
    await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
    await press(confirmButton());
    await waitFor(() => expect(pickupChosen()).toBe(true));
  });

  it('with no street on the map and no address yet, there is nothing to judge by: it waits for one of the two', async () => {
    await ask();
    // The address of the point does not come, and the streets of the map have not either.
    let answer!: () => void;
    const late = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async () => { await late; return json([]); });
    await closeMap();
    await waitFor(() => getButton(REQUEST));
    act(() => { useRideStore.setState((s) => ({ draft: { ...s.draft, pickup: { ...s.draft.pickup!, location: { latitude: 23.1290, longitude: -82.3520 } } } })); });
    await waitFor(() => expect(isDisabled(getButton(REQUEST))).toBe(false));
    await request();
    await drawMap();
    await sleep(400);
    expect(isDisabled(confirmButton())).toBe(true);
    // The streets are down: the map says it is idle.
    await act(async () => { (mapStandIn.mapProps.onMapIdle as () => void)(); });
    expect(isDisabled(confirmButton())).toBe(false);
    await act(async () => { answer(); });
  });

  // Codex, fourth review: «Punto en el mapa» is not something to judge by.
  it('no street on the map and no address of the point: it says to type the pickup, and waits for the streets', async () => {
    phone.last = fix({ latitude: 22.65, longitude: -81.9 }, HOUR);
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    await renderScreen(HomeScreen);
    await waitFor(() => expect(pickup()).not.toBeNull());
    await act(async () => {
      const { draft: d } = useRideStore.getState();
      useRideStore.setState({ flowStep: 'selecting', draft: { ...d, dropoff: { address: 'Playa Larga', location: { latitude: 22.70, longitude: -81.95 } } } });
    });
    await waitFor(() => expect(isDisabled(getButton(/^Solicitar viaje/))).toBe(false), 15_000);
    await request(/^Solicitar viaje/);
    await drawMap();
    await waitFor(() => expect(screenText()).toContain('Vuelve y escribe la recogida en el buscador.'), 15_000);
    expect(isDisabled(confirmButton())).toBe(true);
    await act(async () => { confirmButton().click(); });
    await sleep(50);
    expect(mapIsOpen()).toBe(true);
    expect(pickupChosen()).toBe(false);
    // The streets come: now the rider sees where the pin is, and that there is no street near.
    await act(async () => { (mapStandIn.mapProps.onMapIdle as () => void)(); });
    await waitFor(() => expect(isDisabled(getButton('Confirmar de todos modos'))).toBe(false), 15_000);
    expect(screenText()).not.toContain('Vuelve y escribe la recogida en el buscador.');
  });

  // Codex, fifth review: the streets and the address are of the point under the pin, not of the one before.
  describe('the map taken to another neighbourhood, on a slow network', () => {
    let answer!: () => void;
    const goTo = async (point: Point) => {
      mapStandIn.center = [point.longitude, point.latitude];
      await moveCamera({ zoom: 17, center: mapStandIn.center });
    };
    const idle = (point?: Point) => act(async () => {
      (mapStandIn.mapProps.onMapIdle as (state?: unknown) => void)(point && { properties: { center: [point.longitude, point.latitude] } });
    });
    const nothingConfirmed = () => {
      expect(mapIsOpen()).toBe(true);
      expect(pickup()).toMatchObject({ location: CAPITOLIO });
      expect(pickupChosen()).toBe(false);
    };
    beforeEach(async () => {
      await ask();
      await drawMap();
      await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
      const late = new Promise<void>((resolve) => { answer = resolve; });
      backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', async () => {
        await late;
        return json([{ main_street: 'Calle 42', cross_streets: ['5ta', '7ma'], municipality: 'Playa' }]);
      });
    });

    // Each one in a place that no other test of this file asks for: the phone remembers the addresses.
    it.each([['before any street was drawn', false, -82.4600], ['after the streets of the first place were drawn', true, -82.4650]])(
      '%s, it cannot be confirmed with what was seen before', async (_when, drawn, longitude) => {
        const there = { latitude: 23.0950, longitude };
        if (drawn) await idle(CAPITOLIO);
        await goTo(there);
        expect(isDisabled(confirmButton())).toBe(true);
        await sleep(700);
        // This one is late: it was said of the place before.
        await idle(CAPITOLIO);
        expect(isDisabled(confirmButton())).toBe(true);
        expect(screenText()).not.toContain('Prado');
        await act(async () => { confirmButton().click(); });
        await sleep(50);
        nothingConfirmed();

        // The address of the new point comes, without waiting for its streets.
        await act(async () => { answer(); });
        await waitFor(() => expect(screenText()).toContain('Calle 42'));
        await press(confirmButton());
        await waitFor(() => expect(pickup()?.location).toEqual(there));
        expect(pickupChosen()).toBe(true);
      });

    it('nor when it goes there after the tap', async () => {
      const there = { latitude: 23.0950, longitude: -82.4700 };
      await goTo({ latitude: CAPITOLIO.latitude + 0.00005, longitude: CAPITOLIO.longitude });
      await act(async () => { confirmButton().click(); });
      await goTo(there);
      await sleep(1_200);
      nothingConfirmed();
      // Its streets are enough too.
      await idle(there);
      await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
      await act(async () => { answer(); });
    });
  });

  // Codex, sixth review: a theme that changes loads the map again, and nothing of the map before answers for it.
  describe('the theme changes with the question on screen', () => {
    const theme = (resolvedScheme: 'light' | 'dark') => act(async () => { themeStore.setState({ resolvedScheme } as never); });
    const veil = () => document.querySelector('[data-testid="map-veil"]');
    const idle = () => act(async () => { (mapStandIn.mapProps.onMapIdle as () => void)(); });
    afterEach(() => { themeStore.setState({ resolvedScheme: 'light' } as never); });
    /** The address of this point never comes: only the streets of the map can be judged. */
    const askWithoutAddress = async (location: Point) => {
      await ask();
      await closeMap();
      await waitFor(() => getButton(REQUEST));
      backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => never());
      act(() => { useRideStore.setState((s) => ({ draft: { ...s.draft, pickup: { ...s.draft.pickup!, location } } })); });
      await waitFor(() => expect(isDisabled(getButton(REQUEST))).toBe(false));
      await request();
      await drawMap();
    };

    it('the map before says where it stopped, late: "Confirmar" waits for the streets of this one', async () => {
      await askWithoutAddress({ latitude: 23.1270, longitude: -82.3500 });
      let say!: (center: [number, number]) => void;
      mapStandIn.answerCenter = () => new Promise((resolve) => { say = resolve; });
      await idle();
      await theme('dark');
      await act(async () => { say([-82.3500, 23.1270]); });
      mapStandIn.answerCenter = null;
      // Nor an event of the map before that comes now.
      await idle();
      await drawMap();
      await sleep(400);
      expect(isDisabled(confirmButton())).toBe(true);
      await act(async () => { confirmButton().click(); });
      await sleep(50);
      expect(mapIsOpen()).toBe(true);
      expect(pickupChosen()).toBe(false);
      await idle();
      expect(isDisabled(confirmButton())).toBe(false);
    });

    it('to dark and back to light before the dark one came: it is off while the map is covered', async () => {
      await ask();
      await drawMap();
      await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
      await theme('dark');
      await theme('light');
      await finishStyle();
      expect(veil(), 'the map is still covered').not.toBeNull();
      expect(isDisabled(confirmButton())).toBe(true);
      await act(async () => { confirmButton().click(); });
      expect(pickupChosen()).toBe(false);
      await waitFor(() => expect(veil()).toBeNull());
      await waitFor(() => expect(isDisabled(confirmButton())).toBe(false));
      await press(confirmButton());
      await waitFor(() => expect(pickupChosen()).toBe(true));
    });
  });

  it('a map that does not load says the other way to choose the pickup, and that way requests', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await ask();
      await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    } finally {
      vi.useRealTimers();
    }
    expect(isDisabled(confirmButton())).toBe(true);
    expect(screenText()).toContain('Vuelve y escribe la recogida en el buscador.');
    await closeMap();
    await typePickup();
    await request();
    await expectRequested({ latitude: 23.1390, longitude: -82.36 });
  });

  it('without the module of the map it says the other way too, and that way requests', async () => {
    mapStandIn.missing = true;
    const said = vi.spyOn(AccessibilityInfo, 'announceForAccessibility');
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    const theOtherWay = 'Sin el mapa no se puede confirmar el punto. Vuelve y escribe la recogida en el buscador.';
    await waitFor(() => expect(screenText()).toContain('Mapa no disponible'));
    expect(screenText()).toContain(theOtherWay);
    expect(said.mock.calls).toEqual([[theOtherWay]]);
    await press(getButton('Cerrar'));
    await typePickup();
    await request();
    await expectRequested({ latitude: 23.1390, longitude: -82.36 });
  });
});

// Codex, second review of TG-355: what is known of the rider and of the price while the map is open.
// Codex, sixth review: canceling the ride empties the store, and the booking that asked for it went with it.
describe('"Cambiar a Moto" after minutes without a driver', { timeout: 30_000 }, () => {
  const MOTO = 'Solicitar viaje Moto · 1,250 CUP';
  /** Each ride has its own: the app remembers whose pickup it wrote. */
  let rideId = '';
  let rides = 0;
  beforeEach(() => {
    rideId = `99999999-9999-4999-8999-${String(++rides).padStart(12, '0')}`;
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
  });
  /** A ride asked for with the phone still there, that has been searching for 200 seconds. Then the phone answers nothing. */
  async function searchingFor(choosePickup?: () => Promise<void>) {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      rideId = (req.body as { id: string }).id;
      return json({
        ...(req.body as object), id: rideId, customer_id: RIDER.id, status: 'searching', driver_id: null, service_type: 'moto_deportiva', requester_rides_along: true,
        pickup_location: pickup()!.location, dropoff_location: draft().dropoff!.location, created_at: new Date(Date.now() - 200_000).toISOString(),
      }, { status: 201 });
    });
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    await choosePickup?.();
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(1), 10_000);
    phone.now = never;
    // 200 seconds later nobody knows where the phone is.
    act(() => useRideStore.getState().forgetLatestPosition());
  }
  const changeToMoto = async () => {
    await press(await waitFor(() => getButton('Cambiar a Moto'), 10_000));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('selecting'), 10_000);
    await waitFor(() => expect(useRideStore.getState()).toMatchObject({ pendingFares: [], isLoading: false }), 10_000);
    // Its price can be on screen before the button takes a tap.
    await sleep(300);
    await waitFor(() => expect(isDisabled(getButton(MOTO))).toBe(false), 10_000);
    await press(getButton(MOTO));
  };

  it.each([['written', true], ['from the app', false]])('B3: a lost Moto Deportiva answer preserves whether the pickup was %s', async (_origin, chosen) => {
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    if (chosen) await typePickup();
    const at = pickup()!.location;
    const to = draft().dropoff!.location;
    await act(async () => { useRideStore.getState().setServiceType('moto_deportiva'); });
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      throw new TypeError('Network request failed');
    });
    await request(/^Solicitar viaje Moto Deportiva/);
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await waitFor(() => expect(useRideStore.getState().isLoading).toBe(false));
    const sent = inserts()[0]!.body as { id: string; service_type: string };
    expect(sent.service_type).toBe('moto_deportiva');
    rideId = sent.id;
    const saved = { ...sent, customer_id: RIDER.id, status: 'searching', driver_id: null, requester_rides_along: true,
      pickup_location: at, pickup_address: pickup()!.address, dropoff_location: to, dropoff_address: draft().dropoff!.address,
      created_at: new Date(Date.now() - 200_000).toISOString(), scheduled_at: null, payment_method: 'cash', estimated_fare_cup: 1250 };
    phone.last = null;
    phone.now = never;
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    await act(async () => {
      const s = useRideStore.getState();
      s.forgetLatestPosition();
      s.replaceActiveRides({ [rideId]: saved as never });
      s.selectRide(rideId);
    });
    await changeToMoto();
    if (chosen) {
      await waitFor(() => expect(inserts()).toHaveLength(2));
      expect(mapIsOpen()).toBe(false);
      expect(inserts()[1]!.body).toMatchObject({ pickup_location: `POINT(${at.longitude} ${at.latitude})` });
    } else {
      await waitFor(() => expect(screenText()).toContain(QUESTION));
      expect(mapIsOpen()).toBe(true);
      expect(inserts()).toHaveLength(1);
    }
  });

  describe.each([['one ride at a time', false], ['a ride for someone else too', true]])('%s', (_, trackingRideSlots) => {
    beforeEach(() => { useRideStore.setState({ trackingRideSlots }); });
    afterEach(() => { useRideStore.setState({ trackingRideSlots: false }); });

    it('the pickup the app wrote is old by now: it asks', async () => {
      await searchingFor();
      await changeToMoto();
      await waitFor(() => expect(screenText()).toContain(QUESTION), 10_000);
      expect(inserts()).toHaveLength(1);
    });

    it('the one the rider typed goes', async () => {
      await searchingFor(typePickup);
      await changeToMoto();
      await waitFor(() => expect(inserts()).toHaveLength(2), 10_000);
      expect(screenText()).not.toContain(QUESTION);
    });
  });

  // Codex, seventh review: only a pickup that is known to be the rider's goes without the question.
  describe('the app was closed and opened again meanwhile', () => {
    const NOTES = '@tricigo/chosen_pickup_rides';
    async function reopen() {
      useRideStore.setState({
        activeRide: {
          id: rideId, customer_id: RIDER.id, status: 'searching', driver_id: null, service_type: 'moto_deportiva', payment_method: 'cash',
          requester_rides_along: true, created_at: new Date(Date.now() - 200_000).toISOString(), scheduled_at: null, estimated_fare_cup: 1250,
          pickup_location: CAPITOLIO, pickup_address: 'Prado', dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Hotel Nacional',
        } as never,
        flowStep: 'searching',
      });
      await renderScreen(HomeScreen);
      await changeToMoto();
    }
    const notes = (answer: (ids: string) => Promise<string | null>) => {
      const read = AsyncStorage.getItem.bind(AsyncStorage);
      const spy = vi.spyOn(AsyncStorage, 'getItem').mockImplementation((key: string) => (key === NOTES ? answer(JSON.stringify([rideId])) : read(key)));
      return () => spy.mockRestore();
    };

    it('the pickup the rider chose goes', async () => {
      await AsyncStorage.setItem(NOTES, JSON.stringify([rideId]));
      await reopen();
      await waitFor(() => expect(inserts()).toHaveLength(1), 10_000);
      expect(screenText()).not.toContain(QUESTION);
    });

    it.each<[string, (ids: string) => Promise<string | null>]>([
      ['there is no note of it', async () => null],
      ['the phone takes its time', (ids) => new Promise((resolve) => { setTimeout(() => resolve(ids), 2_100); })],
      ['the phone cannot read', () => Promise.reject(new Error('disk'))],
      ['the phone never answers', () => never()],
    ])('%s: it asks', async (_why, answer) => {
      const restore = notes(answer);
      try {
        await reopen();
        await waitFor(() => expect(screenText()).toContain(QUESTION), 10_000);
        expect(inserts()).toHaveLength(0);
      } finally {
        restore();
      }
    });
  });
});

describe('the clock of the phone changes', { timeout: 30_000 }, () => {
  /** The rider books and stays on the sheet; afterwards the phone does not say where it is. */
  async function bookAndLoseSignal() {
    phone.last = fix(CAPITOLIO, HOUR);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    phone.now = never;
  }
  /** The time that passes, awake, and then somebody (or the network) changes the hour. */
  function pass(ms: number, change: number) {
    vi.advanceTimersByTime(ms);
    vi.setSystemTime(Date.now() + change);
  }
  /** What the phone does with an app that leaves the front, or comes back to it. */
  async function appIs(state: 'hidden' | 'visible') {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  }
  afterEach(() => vi.useRealTimers());

  it.each([
    [59, -60], [60, -60], [61, -60], [62, -60], [30, -31], [125, -126], [59, +60],
  ])('%i minutes later, moved %i minutes: the position is still that old, and it asks', async (minutes, change) => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'], shouldAdvanceTime: true });
    await bookAndLoseSignal();
    pass(minutes * MINUTE, change * MINUTE);
    // The price is as old as the clock says: the question comes before it.
    await request(/^Solicitar viaje/);
    await expectQuestion();
  });

  it('moved while the position is recent: it is still recent, and it does not ask', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'], shouldAdvanceTime: true });
    await bookAndLoseSignal();
    pass(30_000, -HOUR);
    await request();
    await expectRequested();
  });

  // The phone's stored position brings only a date, and dates are what a change of hour makes lie.
  it.each([['back', 61 * MINUTE, -HOUR], ['forward', -59 * MINUTE, +HOUR]])(
    'the position the phone had stored looks recent after the hour goes %s: it says nothing', async (_way, age, change) => {
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      phone.last = fix(CAPITOLIO, age);
      await book();
      vi.setSystemTime(Date.now() + change);
      await appIs('hidden');
      await appIs('visible');
      await request();
      await expectQuestion();
    });

  // An Android phone that sleeps stops its uptime too. It cannot sleep with the app in front.
  it('what was known before the app left the front does not count when it is back', async () => {
    vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
    await bookAndLoseSignal();
    // One question of before is still waiting for its answer.
    let late!: (pos: Fix) => void;
    phone.now = () => new Promise<Fix>((resolve) => { late = resolve; });
    await appIs('visible');
    phone.now = never;
    await appIs('hidden');
    // An hour and a minute asleep, and the hour goes back: the date says a minute, and the uptime nothing.
    vi.setSystemTime(Date.now() + MINUTE);
    await appIs('visible');
    await act(async () => { late(fix(CAPITOLIO)); });
    await request();
    await expectQuestion();
  });

  // Codex, ninth review: the position is of an hour ago, and the hour went back one before the app opened. It
  // looks measured now, and an iPhone can give it again when it is asked to measure.
  describe('on an iPhone', () => {
    const os = Platform.OS;
    beforeEach(() => { Object.assign(Platform, { OS: 'ios' }); });
    afterEach(() => { Object.assign(Platform, { OS: os }); });

    it('set back before the app opened: the old position looks new, and it asks', async () => {
      const old = fix(CAPITOLIO);
      phone.last = old;
      phone.now = async () => old;
      await book();
      await request();
      await expectQuestion();
    });

    it.each([['an hour', HOUR], ['a few seconds', 3_000]])('that measures where it is, with one of %s stored: requested, no question', async (_age, age) => {
      phone.last = fix(CAPITOLIO, age);
      phone.now = async () => fix(ACROSS_THE_STREET);
      await book();
      await request();
      await expectRequested();
    });
  });

  // Codex, tenth review: the app knew an older one, and at this question the phone did not say what it had.
  it.each<[string, () => Promise<null>]>([['nothing', async () => null], ['an error', () => Promise.reject(new Error('no'))]])(
    'on an iPhone whose hour went back, that answers %s about what it had: it asks; when it says it and measures, it does not', async (_what, stored) => {
      const os = Platform.OS;
      Object.assign(Platform, { OS: 'ios' });
      onTestFinished(() => { Object.assign(Platform, { OS: os }); });
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      const answers = vi.mocked(Location.getLastKnownPositionAsync).getMockImplementation()!;
      phone.last = fix(CAPITOLIO, 2 * HOUR);
      await book();
      const hourOld = fix(CAPITOLIO, HOUR);
      vi.setSystemTime(Date.now() - HOUR);
      vi.mocked(Location.getLastKnownPositionAsync).mockImplementation(stored as never);
      phone.now = async () => hourOld;
      await locate();
      await waitFor(() => expect(isDisabled(getButton('Centrar en mi ubicación'))).toBe(false));
      await request();
      await expectQuestion();

      await closeMap();
      vi.mocked(Location.getLastKnownPositionAsync).mockImplementation(answers);
      phone.last = hourOld;
      phone.now = async () => fix(ACROSS_THE_STREET);
      await waitFor(() => getButton(REQUEST));
      await locate();
      await waitFor(() => expect(useRideStore.getState().latestPosition).not.toBeNull());
      await request();
      await expectRequested();
    });

  it('back in front, a new position counts', async () => {
    await bookAndLoseSignal();
    await appIs('hidden');
    phone.now = async () => fix(ACROSS_THE_STREET);
    await appIs('visible');
    await request();
    await expectRequested();
  });
});

describe('"Centrar en mi ubicación" is a reading like any other', { timeout: 30_000 }, () => {
  it('on the booking map it says the rider is still there: "Solicitar" goes on', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    phone.now = async () => fix(ACROSS_THE_STREET);
    await locate();
    await waitFor(() => expect(isDisabled(getButton('Centrar en mi ubicación'))).toBe(false));
    await request();
    await expectRequested();
  });

  // Codex, eighth review: with only the approximate location, 2 km off, it took the pin there as if it knew.
  it.each([[2_000, true], [10, false]])('a position %i m off: the map goes there, and says when it is approximate', async (accuracy, approximate) => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    vi.mocked(Toast.show).mockClear();
    phone.now = async () => { const pos = fix(MIRAMAR); return { ...pos, coords: { ...pos.coords, accuracy } } as Fix; };
    await locate();
    await waitFor(() => expect(mapStandIn.setCamera).toHaveLength(1));
    await waitFor(() => expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toEqual(approximate ? [tr('ride.location_approximate', { ns: 'rider' })] : []));
  });

  // Codex, tenth review: with one stored from the future, no other was known to be new until the hour caught up.
  it('on an iPhone whose hour went back, it works at once, and "Solicitar" still asks', async () => {
    const os = Platform.OS;
    Object.assign(Platform, { OS: 'ios' });
    onTestFinished(() => { Object.assign(Platform, { OS: os }); });
    phone.last = fix(CAPITOLIO, -HOUR);
    await book();
    await openMapOfPickup();
    await drawMap();
    vi.mocked(Toast.show).mockClear();
    phone.now = async () => fix(ACROSS_THE_STREET);
    await locate();
    await waitFor(() => expect(mapStandIn.setCamera).toHaveLength(1));
    expect(mapStandIn.setCamera[0]).toMatchObject({ centerCoordinate: [ACROSS_THE_STREET.longitude, ACROSS_THE_STREET.latitude] });
    expect(Toast.show).not.toHaveBeenCalled();
    await closeMap();
    await request();
    await expectQuestion();
  });

  it('on the question it says the rider is still there: closed, the next tap requests', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    phone.now = async () => fix(ACROSS_THE_STREET);
    await locate();
    await waitFor(() => expect(mapStandIn.setCamera).toHaveLength(1));
    await closeMap();
    await waitFor(() => getButton(REQUEST));
    await request();
    await expectRequested();
  });

  it('a phone that answers after the button gave up still counts', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    let answer!: (pos: Fix) => void;
    phone.now = () => new Promise<Fix>((resolve) => { answer = resolve; });
    await locate();
    await waitFor(() => expect(answer).toBeTypeOf('function'));
    // The rider goes on: the button is still turning when the answer comes.
    await openMapOfPickup();
    await act(async () => { answer(fix(ACROSS_THE_STREET)); });
    await closeMap();
    await waitFor(() => getButton(REQUEST));
    await request();
    await expectRequested();
  });
});

describe('the discount belongs to the fare it was computed for', { timeout: 30_000 }, () => {
  /** A price that depends on the distance, so another pickup is another fare. */
  const priceByDistance = () => backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      id: slug, slug, is_active: true, base_fare_cup: 0, per_km_rate_cup: 1000, per_minute_rate_cup: 0, min_fare_cup: 1250, max_passengers: 4,
    }] : []);
  });
  const fare = () => useRideStore.getState().fareEstimate?.estimated_fare_cup;
  const discount = () => useRideStore.getState().promoResult?.discountAmount;
  const priceShown = () => Number(/([\d,]+) CUP/.exec(getButton(/^Solicitar viaje/).getAttribute('aria-label') ?? getButton(/^Solicitar viaje/).textContent ?? '')?.[1]?.replace(/,/g, ''));

  it('the map is opened again while the code is checked: the discount left is the one of the new fare', async () => {
    priceByDistance();
    phone.last = fix(CAPITOLIO, HOUR);
    await book({ price: /^Solicitar viaje Triciclo/ });
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(discount()).toBeGreaterThan(0));
    const first = { fare: fare()!, discount: discount()! };
    expect(first.discount).toBe(Math.floor(first.fare * 0.1));

    // From now on the answer about the code does not come until the test says so.
    const checks: number[] = [];
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/rpc/validate_promo_code', async (req) => {
      const { p_fare_amount } = req.body as { p_fare_amount: number };
      checks.push(p_fare_amount);
      await answered;
      return json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', code: 'AMIGO10', type: 'percentage', discount_amount: Math.floor(p_fare_amount * 0.1) });
    });
    await request(/^Solicitar viaje Triciclo/);
    await expectQuestion();
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    await waitFor(() => expect(checks).toHaveLength(1));
    const second = fare()!;
    expect(second).toBeGreaterThan(first.fare + 500);

    // The code is still being checked, and the rider opens the map again and closes it.
    await openMapOfPickup();
    await waitFor(() => expect(mapIsOpen()).toBe(true));
    await closeMap();
    await waitFor(() => expect(fare()).toBe(second));
    // Nothing can be requested with the other fare's discount.
    await waitFor(() => expect(isDisabled(getButton(/^Solicitar viaje|^Actualizando/))).toBe(true));
    await act(async () => { answer(); });

    await waitFor(() => expect(discount()).toBe(Math.floor(second * 0.1)));
    await waitFor(() => expect(priceShown()).toBe(second - Math.floor(second * 0.1)));
    await request(/^Solicitar viaje Triciclo/);
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect(inserts()[0]!.body).toMatchObject({ estimated_fare_cup: second, discount_amount_cup: Math.floor(second * 0.1) });
    expect(checks).toEqual([second]);
  });

  // TG-106: another vehicle's fare waits for a tap, also while the map's own check is on its way.
  it.each([
    ['another vehicle, with another fare', 2500, () => useRideStore.getState().setServiceType('moto_standard')],
    ['another vehicle, with the same fare', 1250, () => useRideStore.getState().setServiceType('moto_standard')],
    ['another way to pay', 1250, () => useRideStore.getState().setPaymentMethod('tricicoin')],
  ])('%s, chosen while the code is checked after the map: the code waits for a tap', async (_, motoFare, change) => {
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{
        id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1,
        min_fare_cup: slug === 'moto_standard' ? motoFare : 1250, max_passengers: 4,
      }] : []);
    });
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(discount()).toBeGreaterThan(0));
    let checks = 0;
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/rpc/validate_promo_code', async (req) => {
      const { p_fare_amount } = req.body as { p_fare_amount: number };
      checks += 1;
      await answered;
      return json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', code: 'AMIGO10', type: 'percentage', discount_amount: Math.floor(p_fare_amount * 0.1) });
    });
    await openMapOfPickup();
    await waitFor(() => expect(mapIsOpen()).toBe(true));
    await closeMap();
    await waitFor(() => expect(checks).toBe(1));
    await act(async () => { change(); });
    await act(async () => { answer(); });
    await sleep(300);
    expect(checks).toBe(1);
    expect(promoResultOf(useRideStore.getState())?.valid ? 'applied by itself' : 'waits').toBe('waits');
  });

  // 10 % of 1,250 are 125. On a fare of 500 the screen showed −125 and 375 while the code was checked.
  it('until the code is checked with the new fare, the price is the whole one', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,125 CUP'));
    await request('Solicitar viaje Triciclo · 1,125 CUP');
    await expectQuestion();

    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 500, max_passengers: 4 }] : []);
    });
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    backend.onPath('/rest/v1/rpc/validate_promo_code', async (req) => {
      const { p_fare_amount } = req.body as { p_fare_amount: number };
      await answered;
      return json({ valid: true, promotion_id: '44444444-4444-4444-8444-444444444444', code: 'AMIGO10', type: 'percentage', discount_amount: Math.floor(p_fare_amount * 0.1) });
    });
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    await waitFor(() => expect(fare()).toBe(500));
    await waitFor(() => expect(screenText()).toContain('500 CUP'));
    expect(screenText()).not.toMatch(/125 CUP|375 CUP/);
    expect(document.querySelector('[data-testid="fare-line-discount"]')?.textContent).toBe('Descuento (AMIGO10)…');

    await act(async () => { answer(); });
    await waitFor(() => getButton('Solicitar viaje Triciclo · 450 CUP'));
    expect(screenText()).toMatch(/50 CUP/);
  });
});

// Codex, tenth review: the pickup confirmed for one ride passed for the one chosen for the next when the ride was
// canceled, or closed from its rating. It is good for one request, whatever happens to the ride.
describe('with several rides, a pickup confirmed on the map is good for one', { timeout: 60_000 }, () => {
  const rider = { ns: 'rider' };
  const DRIVER = '55555555-5555-4555-8555-555555555555';
  const OTHER_ID = '66666666-6666-4666-8666-666666666666';
  const ride = () => useRideStore.getState().activeRide!;
  /** What the server says of the ride later. */
  const later = (change: object) => ({ ...ride(), ...change, updated_at: new Date(Date.now() + 1_000).toISOString() });
  function App() {
    useNotificationSetup(RIDER.id);
    return <HomeScreen />;
  }
  beforeEach(() => { useRideStore.setState({ guestRidesEnabled: true }); });

  /** The old pickup is confirmed on the map and the ride is asked for. From then on the phone says nothing. */
  async function confirmedRide() {
    phone.last = fix(CAPITOLIO, HOUR);
    await renderScreen(App);
    await book({ render: false });
    await request();
    await expectQuestion();
    await confirmOnMap();
    await request();
    await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(RIDE_ID));
    expect(inserts()).toHaveLength(1);
    phone.last = null;
  }
  async function bookAgain() {
    await waitFor(() => getByText('¿A dónde vamos hoy?'), 10_000);
    // The trip stays in the draft.
    expect(pickup()?.location).toEqual(CAPITOLIO);
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await request(/^Solicitar viaje/);
  }

  it.each<[string, () => Promise<void>]>([
    ['the server says it was canceled', async () => {
      await act(async () => { useRideStore.getState().updateRideFromRealtime(later({ status: 'canceled' }) as never); });
    }],
    ['the rider cancels it', async () => {
      backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true, status: 'canceled' }));
      await press(await waitFor(() => getButton(tr('ride.cancel_ride', rider))));
      await press(await waitFor(() => getButton(tr('ride.cancel_search_confirm', rider))));
      await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    }],
    ['it is finished, and rated from its notification', async () => {
      const finished = later({ status: 'completed', driver_id: DRIVER, customer_id: RIDER.id }) as never;
      const other = later({ id: OTHER_ID, status: 'accepted', driver_id: DRIVER, customer_id: RIDER.id, requester_rides_along: false }) as never;
      // The rider looks at the other ride of the two. The watcher sees that this one ended (startGuestRideWatcher).
      const { replaceActiveRides, selectRide, queueRideReview } = useRideStore.getState();
      await act(async () => { replaceActiveRides({ [RIDE_ID]: ride(), [OTHER_ID]: other }); selectRide(OTHER_ID); });
      await act(async () => { queueRideReview(finished); replaceActiveRides({ [OTHER_ID]: other }); });
      backend.onPath('/rest/v1/rides', (req) => (req.path.includes('id=eq.' + RIDE_ID) ? restRowsResponse(req, [finished]) : emptyRestResponse(req)));
      const tap = vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.lastCall![0];
      await act(async () => { tap({ notification: { request: { content: { data: { type: 'ride', ride_id: RIDE_ID } } } } } as never); });
      await waitFor(() => expect(useRideStore.getState().flowStep).toBe('completed'));
      await press(await waitFor(() => getButton('Listo')));
      await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(OTHER_ID));
      await act(async () => { useRideStore.getState().dismissRide(OTHER_ID); });
    }],
  ])('%s: the next booking asks', async (_how, end) => {
    await confirmedRide();
    await end();
    await bookAgain();
    await waitFor(() => expect(screenText()).toContain(QUESTION));
    expect(inserts()).toHaveLength(1);
  });

  it('nobody answered the request, and the ride shows up beside the form: the next one asks', async () => {
    backend.onPath('/rest/v1/rides', () => { throw new TypeError('Network request failed'); });
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    await confirmOnMap();
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await waitFor(() => expect(useRideStore.getState().isLoading).toBe(false));
    const sent = inserts()[0]!.body as { id: string };
    const { id } = sent;
    const saved = { ...sent, status: 'searching', pickup_location: CAPITOLIO, dropoff_location: draft().dropoff!.location, created_at: new Date().toISOString() };
    const { replaceActiveRides, selectRide, dismissRide, resumeBooking } = useRideStore.getState();
    await act(async () => { replaceActiveRides({ [id]: saved as never }); });
    expect(useRideStore.getState().bookingStep).toBe('selecting');
    await act(async () => { selectRide(id); });
    await act(async () => { dismissRide(id); });
    await act(async () => { resumeBooking(); });
    await request(/^Solicitar viaje/);
    await waitFor(() => expect(screenText()).toContain(QUESTION));
    expect(inserts()).toHaveLength(1);
  });

  it('B1: swapping both before recovery and after closing a lost request never reuses its choice', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      throw new TypeError('Network request failed');
    });
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    await confirmOnMap();
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(1));
    await waitFor(() => expect(useRideStore.getState().isLoading).toBe(false));
    const sent = inserts()[0]!.body as { id: string };
    const saved = { ...sent, status: 'searching', pickup_location: CAPITOLIO,
      dropoff_location: draft().dropoff!.location, created_at: new Date().toISOString() };
    await act(async () => {
      const s = useRideStore.getState();
      s.swapPickupDropoff();
      s.replaceActiveRides({ [sent.id]: saved as never });
      s.selectRide(sent.id);
      s.dismissRide(sent.id);
      s.resumeBooking();
      s.swapPickupDropoff();
      s.setDropoff('Miramar', MIRAMAR);
      s.forgetLatestPosition();
    });
    await sleep(1_200); // the button ignores a second tap for a second
    await waitFor(() => expect(isDisabled(getButton(/^Solicitar viaje/))).toBe(false));
    await request(/^Solicitar viaje/);
    await waitFor(() => expect(screenText()).toContain(QUESTION));
    expect(openedAt()).toEqual([CAPITOLIO.longitude, CAPITOLIO.latitude]);
    expect(inserts()).toHaveLength(1);
  });

  it('a booking on hold keeps the one the rider chose for it', async () => {
    await confirmedRide();
    phone.last = fix(CAPITOLIO, HOUR);
    await press(await waitFor(() => getButton(tr('guest_ride.book_another', rider))));
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    await waitFor(() => getButton(REQUEST));
    await typeInto(getField(tr('guest_ride.name', rider)), 'Mara Prueba');
    await typeInto(getField(tr('guest_ride.phone', rider)), '5 000 0100');
    await typePickup();
    await act(async () => { useRideStore.getState().selectRide(RIDE_ID); });
    await act(async () => { useRideStore.getState().updateRideFromRealtime(later({ status: 'canceled' }) as never); });
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('selecting'));
    expect(pickup()).toMatchObject({ location: { latitude: 23.1390, longitude: -82.36 } });
    await request(/^Solicitar viaje/);
    await waitFor(() => expect(inserts()).toHaveLength(2));
    expect(screenText()).not.toContain(QUESTION);
  });
});

describe('a code and the booking it was applied to', { timeout: 30_000 }, () => {
  const DISCOUNTED = 'Solicitar viaje Triciclo · 1,125 CUP';
  const PROMO = '44444444-4444-4444-8444-444444444444';
  async function applyCode() {
    await press(getByText('Código promocional'));
    await typeInto(await waitFor(() => getField('Ingresa un código')), 'AMIGO10');
    await press(getButton('Aplicar'));
    await waitFor(() => getButton(DISCOUNTED));
  }
  const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const box = () => byTestId('fare-box');
  const line = (key: string) => byTestId(`fare-line-${key}`);
  const lines = () => Array.from(box()!.querySelectorAll('[data-testid^="fare-line-"]')).map((el) => (el as HTMLElement).dataset.testid);
  const room = () => ['minWidth', 'minHeight'].map((side) => getComputedStyle(box()!)[side as 'minWidth']);
  /** jsdom has no layout: the box of the price has a size here, and the phone tells it. */
  async function tellBoxSize() {
    for (const [side, size] of [['offsetWidth', 328], ['offsetHeight', 143]] as const) {
      const spy = vi.spyOn(HTMLElement.prototype, side, 'get').mockImplementation(function (this: HTMLElement) { return this.dataset.testid === 'fare-box' ? size : 0; });
      onTestFinished(() => { spy.mockRestore(); });
    }
    await act(async () => { tellSize(box()!); });
    await sleep(20);
  }
  const homeSearch = () => press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  /** The first ride ends, and the rider is on the home. */
  async function finishRide() {
    await act(async () => {
      const { activeRide, updateRideFromRealtime } = useRideStore.getState();
      updateRideFromRealtime({ ...activeRide!, status: 'completed', driver_id: '55555555-5555-4555-8555-555555555555', updated_at: new Date(Date.now() + 1000).toISOString() } as never);
    });
    await act(async () => { useRideStore.getState().dismissRide(RIDE_ID); });
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
  }

  // Review of TG-355: the sheet took every new booking for one coming back from the map, and showed a
  // discount that was already spent. The server drops it, and the rider paid more than what they saw.
  it('used in one ride, it is not applied by itself to the next booking of the same trip', async () => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await applyCode();
    await request(DISCOUNTED);
    await expectQuestion();
    await confirmOnMap();
    phone.now = async () => fix(CAPITOLIO);
    await request(DISCOUNTED);
    await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(RIDE_ID));
    expect(inserts()[0]!.body).toMatchObject({ promo_code_id: PROMO });

    backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({ valid: false, error: 'already_used' }));
    await finishRide();
    await homeSearch();
    await request();
    await waitFor(() => expect(inserts()).toHaveLength(2));
    expect((inserts()[1]!.body as { promo_code_id?: string }).promo_code_id ?? null).toBeNull();
  });

  // Codex, eighth review: the pickup confirmed for one ride passed for the one chosen for the next.
  it('the pickup confirmed for a ride is asked about again in the next booking', async () => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await request();
    await expectQuestion();
    await confirmOnMap();
    await waitFor(() => expect(pickupChosen()).toBe(true));
    await request();
    await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(RIDE_ID));
    phone.last = null;
    await finishRide();
    expect(pickup()?.location).toEqual(CAPITOLIO);
    await homeSearch();
    await request();
    await waitFor(() => expect(screenText()).toContain(QUESTION));
    expect(inserts()).toHaveLength(1);
  });

  // The rider is at the destination of the ride before: the next one starts without a price, and that kept
  // the code. The map closing had it checked again, and said "Ya usaste este código" of one nobody typed.
  it('nor to one that starts too close to have a price, when its destination is moved on the map', async () => {
    useRideStore.setState({ guestRidesEnabled: true, trackingRideSlots: true });
    phone.last = fix(CAPITOLIO);
    phone.now = async () => fix(CAPITOLIO);
    await book();
    await applyCode();
    await request(DISCOUNTED);
    await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(RIDE_ID));
    const checks: unknown[] = [];
    backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => { checks.push(req.body); return json({ valid: false, error: 'already_used' }); });
    const there = draft().dropoff!.location;
    phone.last = fix(there);
    phone.now = async () => fix(there);
    await finishRide();
    await waitFor(() => expect(pickup()?.location).toEqual(there));
    await homeSearch();
    await waitFor(() => expect(screenText()).toContain('muy cerca'));
    expect(promoResultOf(useRideStore.getState())).toBeNull();

    await press(Array.from(document.querySelectorAll<HTMLElement>('[aria-label="Ajustar en el mapa"]')).at(-1)!);
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    await waitFor(() => getButton(REQUEST));
    await sleep(50);
    expect(checks).toEqual([]);
    expect(screenText()).not.toContain('Ya usaste este código');
  });

  // The fare is the same, and that said nothing about the code: it is checked each time the map closes.
  it.each([['confirmed', confirmOnMap], ['closed', () => closeMap()]])(
    'expired while the map was open, and the map is %s on the same fare: its discount is not offered any more', async (_how, leaveMap) => {
      phone.last = fix(CAPITOLIO, HOUR);
      await book();
      await applyCode();
      await request(DISCOUNTED);
      await expectQuestion();
      backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({ valid: false, error: 'expired' }));
      await leaveMap();
      await waitFor(() => expect(screenText()).toContain('Código expirado'));
      await waitFor(() => getButton(REQUEST));
      phone.now = async () => fix(CAPITOLIO);
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      await request();
      await expectRequested();
      expect((inserts()[0]!.body as { promo_code_id?: string }).promo_code_id ?? null).toBeNull();
    });

  // The same fare: 125 CUP went on being taken off with the button waiting for the answer. The line of
  // the discount stays, without an amount, and the box is as tall as it was before the map: the sheet
  // does not jump when the discount goes, nor when it comes back.
  it.each([
    ['still good', { valid: true, promotion_id: PROMO, code: 'AMIGO10', type: 'percentage', discount_amount: 125 }],
    ['expired', { valid: false, error: 'expired' }],
  ])('back from the map, its discount is not taken off until the answer comes: %s', async (_how, answer) => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await applyCode();
    expect(line('discount')!.textContent).toBe('Descuento (AMIGO10)-125 CUP');
    const before = lines();
    await tellBoxSize();
    await request(DISCOUNTED);
    await expectQuestion();
    let say: (() => void) | undefined;
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => new Promise<Response>((resolve) => { say = () => resolve(json(answer)); }));
    await closeMap();
    await waitFor(() => expect(say).toBeTypeOf('function'));

    expect(line('discount')!.textContent).toBe('Descuento (AMIGO10)…');
    expect(line('discount')!.getAttribute('aria-label')).toBe('Descuento (AMIGO10): Comprobando…');
    expect(screenText()).not.toMatch(/125 CUP/);
    const button = getButton(REQUEST);
    expect(isDisabled(button)).toBe(true);
    expect(lines()).toEqual(before);
    expect(room()).toEqual(['328px', '143px']);

    await act(async () => { say!(); });
    if (answer.valid) {
      await waitFor(() => getButton(DISCOUNTED));
      expect(line('discount')!.textContent).toBe('Descuento (AMIGO10)-125 CUP');
      expect(lines()).toEqual(before);
    } else {
      await waitFor(() => expect(screenText()).toContain('Código expirado'));
      expect(line('discount')).toBeNull();
      expect(isDisabled(getButton(REQUEST))).toBe(false);
    }
  });

  // A partner place at the destination takes 100 CUP and the code 125: the larger counts. While the code was
  // asked about, the place took its line, and its longer name made the box taller for a moment.
  it('with a partner place worth less, its line does not become the one of the place meanwhile', async () => {
    backend.onPath('/rest/v1/rpc/get_partner_discount_for_dropoff', () =>
      json({ found: true, place_id: 'x', place_name: 'Restaurante La Bodeguita del Medio', discount_cup: 100, discount_pct: 8 }));
    phone.last = fix(CAPITOLIO, HOUR);
    await book({ price: 'Solicitar viaje Triciclo · 1,150 CUP' });
    await applyCode();
    await request(DISCOUNTED);
    await expectQuestion();
    let say: ((answer: object) => void) | undefined;
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => new Promise<Response>((resolve) => { say = (answer) => resolve(json(answer)); }));
    await closeMap();
    await waitFor(() => expect(say).toBeTypeOf('function'));
    await sleep(50);
    expect(line('discount')!.textContent).toBe('Descuento (AMIGO10)…');
    expect(isDisabled(getButton(REQUEST))).toBe(true);

    await act(async () => { say!({ valid: false, error: 'expired' }); });
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,150 CUP'));
    expect(line('discount')!.textContent).toBe('Descuento (Restaurante La Bodeguita del Medio)-100 CUP');
  });

  it('another pickup from the map: the box of the price stays as it was while the new one comes', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await applyCode();
    await tellBoxSize();
    await request(DISCOUNTED);
    await expectQuestion();
    let price!: () => void;
    const priced = new Promise<void>((resolve) => { price = resolve; });
    backend.onPath('/rest/v1/service_type_configs', async (req) => {
      await priced;
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 1250, max_passengers: 4 }] : []);
    });
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    await waitFor(() => getButton('Calculando...'));
    expect(box()!.textContent).toBe('Tarifa estimadaCalculando...');
    expect(room()).toEqual(['328px', '143px']);
    await act(async () => { price(); });
    await waitFor(() => getButton(DISCOUNTED));

    // The next booking does not keep the room of this one.
    const { dropoff } = draft();
    await act(async () => { useRideStore.getState().resetDraft(); useRideStore.getState().setFlowStep('idle'); });
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    let hold!: () => void;
    const held = new Promise<void>((resolve) => { hold = resolve; });
    backend.onPath('/rest/v1/service_type_configs', async (req) => { await held; return emptyRestResponse(req); });
    await act(async () => {
      const { draft: fresh } = useRideStore.getState();
      useRideStore.setState({ flowStep: 'selecting', draft: { ...fresh, pickup: { address: 'Prado', location: CAPITOLIO }, dropoff } });
    });
    await waitFor(() => getButton('Calculando...'));
    expect(box()).toBeNull();
    await act(async () => { hold(); });
  });

  it('stays when the price fails and "Reintentar" asks for it again', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await applyCode();
    await request(DISCOUNTED);
    await expectQuestion();
    let online = false;
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      if (!online) throw new TypeError('Network request failed');
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: 1250, max_passengers: 4 }] : []);
    });
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    const retry = await waitFor(() => getButton('Reintentar'));
    online = true;
    await press(retry);
    await waitFor(() => getButton(DISCOUNTED));
  });

  it('that could not be checked again says so, not that it is wrong, and asks the whole price', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await book();
    await applyCode();
    await request(DISCOUNTED);
    await expectQuestion();
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ id: slug, slug, is_active: true, base_fare_cup: 0, per_km_rate_cup: 1000, per_minute_rate_cup: 0, min_fare_cup: 1250, max_passengers: 4 }] : []);
    });
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => { throw new TypeError('Network request failed'); });
    await drawMap();
    await dragTo({ latitude: 23.1200, longitude: -82.3500 });
    await press(confirmButton());
    await waitFor(() => expect(screenText()).toContain(tr('ride.promo_check_failed_line', { ns: 'rider', code: 'AMIGO10' })));
    expect(screenText()).not.toContain('Código inválido');
    await waitFor(() => expect(isDisabled(getButton(/^Solicitar viaje Triciclo/))).toBe(false));
    expect(document.querySelector('[data-testid="fare-line-discount"]')).toBeNull();
    expect(useRideStore.getState().promoResult).toBeNull();
  });

  it('while it has to be checked again, asking for the ride sends nothing, whoever asks', async () => {
    // The button is off then. This is the last door, for any other way of getting to it.
    let actions!: ReturnType<typeof useRideActions>;
    const Probe = () => { actions = useRideActions(); return null; };
    phone.last = fix(CAPITOLIO, 1000);
    await book();
    await cleanupScreens();
    useRideStore.getState().setPromoCode('AMIGO10');
    useRideStore.getState().setPromoResult({ valid: true, discountAmount: 300, fareCup: 3000, promotionId: PROMO });
    useRideStore.getState().keepPromoOverMap();
    await renderScreen(Probe);
    await act(async () => { await actions.confirmRide(); });
    expect(inserts()).toHaveLength(0);
    expect(vi.mocked(Toast.show).mock.calls.map(([toast]) => toast.text1)).toContain('Espera, validando código...');

    useRideStore.getState().setPromoResult({ valid: true, discountAmount: 125, fareCup: 1250, promotionId: PROMO });
    await act(async () => { await actions.confirmRide(); });
    await waitFor(() => expect(inserts()).toHaveLength(1));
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

  // Codex, 14th review. The position of the ride being shared arrives with a question on its way.
  it('an answer measured before the shared ride said the rider moved does not bring back where they were', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    const answers: Array<(pos: Fix) => void> = [];
    phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
    await book();
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(2));
    const [first, second] = answers;
    await act(async () => { second!(fix(CAPITOLIO)); });
    await sleep(5);
    await act(async () => { noteUnaskedFix(fix({ ...CAPITOLIO, latitude: CAPITOLIO.latitude + 0.002 }) as never); });
    await act(async () => { first!(fix(CAPITOLIO)); });
    await request();
    await expectQuestion();
  });

  // Codex, 15th review: 445 m away and off by 200 m, it does not say where the rider is, but not there.
  it.each([['asked last, the position of before is not enough', 1, true], ['asked first, a precise one of later is', 0, false]])(
    'an imprecise answer from far, %s', async (_, imprecise, asks) => {
      phone.last = fix(CAPITOLIO, HOUR);
      const answers: Array<(pos: Fix) => void> = [];
      phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
      await book();
      await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(2));
      const far = fix({ ...CAPITOLIO, latitude: CAPITOLIO.latitude + 0.004 });
      await act(async () => { answers[1 - imprecise]!(fix(CAPITOLIO)); });
      await act(async () => { answers[imprecise]!({ ...far, coords: { ...far.coords, accuracy: 200 } }); });
      await request();
      if (asks) await expectQuestion();
      else await expectRequested();
    });

  // Codex, 16th review.
  it('two imprecise answers from far, the second vaguer, and then the first question answers the pickup: it asks', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    const answers: Array<(pos: Fix) => void> = [];
    phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
    await book();
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(2));
    const far = (accuracy: number): Fix => ({ coords: { ...CAPITOLIO, latitude: CAPITOLIO.latitude + 0.004, accuracy }, timestamp: Date.now() });
    act(() => { useRideStore.getState().noteLatestPosition({ ...CAPITOLIO, askedAt: performance.now() - 60_000 }); });
    await act(async () => { answers[1]!(far(200)); });
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(3));
    await act(async () => { answers[2]!(far(2_000)); });
    await act(async () => { answers[0]!(fix(CAPITOLIO)); });
    await request();
    await expectQuestion();
  });

  // Codex, 17th review.
  it('the pickup, vaguely the pickup, and at last an answer from far asked between the two: it asks', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    const answers: Array<(pos: Fix) => void> = [];
    phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
    await book();
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(2));
    await act(async () => { void refreshLatestPosition(); });
    await waitFor(() => expect(answers.length).toBeGreaterThanOrEqual(3));
    const [first, second, third] = answers.slice(-3);
    await act(async () => { first!(fix(CAPITOLIO)); });
    await act(async () => { third!({ ...fix(CAPITOLIO), coords: { ...CAPITOLIO, accuracy: 200 } }); });
    await act(async () => { second!(fix({ ...CAPITOLIO, latitude: CAPITOLIO.latitude + 0.004 })); });
    await request();
    await expectQuestion();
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
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await searchDestination();
    await waitFor(() => expect(draft().dropoff?.address).toContain('Hotel Nacional'));
    expect(pickup()).toBeNull();

    await act(async () => { locate(fix(CAPITOLIO)); });
    await waitFor(() => getButton(REQUEST));
    // The app wrote it: like any other, it is asked about when it gets old.
    expect(pickupChosen()).toBe(false);
    await request();
    await expectRequested();
  });
});

it('a phone that takes three minutes to find itself: the pickup it fills is not asked about', { timeout: 30_000 }, async () => {
  const answers: Array<(pos: Fix) => void> = [];
  phone.now = () => new Promise<Fix>((resolve) => { answers.push(resolve); });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await searchDestination();
    await act(async () => { await vi.advanceTimersByTimeAsync(3 * MINUTE); });
    expect(pickup()).toBeNull();
    // Whoever was asking hears it at once: the age of this position is that of the last question.
    await act(async () => { for (const answer of answers) answer(fix(CAPITOLIO)); });
    await request();
    await expectRequested();
  } finally {
    vi.useRealTimers();
  }
});

describe('every kind of booking', { timeout: 30_000 }, () => {
  it('a booking opened without a pickup takes the one the app found, and asks too', async () => {
    phone.last = fix(CAPITOLIO, HOUR);
    await renderScreen(HomeScreen);
    await waitFor(() => expect(pickup()?.address).toContain('Prado'));
    await act(async () => {
      const { draft: d } = useRideStore.getState();
      useRideStore.setState({ flowStep: 'selecting', draft: { ...d, pickup: null, dropoff: { address: 'Hotel Nacional, Calle O esq. 21, Vedado', location: { latitude: 23.1428, longitude: -82.3829 } } } });
    });
    await waitFor(() => expect(pickup()?.address).toContain('Prado'));
    await request();
    await expectQuestion();
  });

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
