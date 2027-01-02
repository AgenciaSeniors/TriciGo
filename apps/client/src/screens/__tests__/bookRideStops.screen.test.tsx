// ============================================================
// Booking a ride with a stop, on the home screen (TG-87).
//
// Seen on the iOS simulator on 2026-12-06: El Capitolio → Parque Central (a
// stop picked in "Lugares populares") → Línea y G. The address card showed
// only the pickup and the destination; the stop was saved as "Paseo del Prado,
// Habana", without its name; "Agregar parada" sat under every vehicle and the
// passenger counter. Fare breakdown copy belongs to TG-106.
//
// Everything below the screen is real (stores, useRide, rideService, the
// estimate and createRide) against a fake backend that answers over HTTP; the
// server's stop surcharge (preview_stops_surcharge, 00633) answers 164 CUP.
// Only the Mapbox map is left out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { lastServiceKey } from '@/services/lastService';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
// The picker takes the place of the whole booking, as on the phone: what the sheet kept is built again after it.
vi.mock('@/components/ConfirmLocationScreen', () => ({
  ConfirmLocationScreen: (props: { onConfirm: (address: string, location: { latitude: number; longitude: number }) => void }) =>
    createElement('button', { onClick: () => props.onConfirm('El Morro', { latitude: 23.15072, longitude: -82.35621 }) }, 'Confirmar este punto'),
}));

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

// The trip is short: the direct fare is the triciclo's minimum, 1,250 CUP.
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

const PICKUP_CORNER = { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' };
const STOP_SURCHARGE_CUP = 164;
const PARQUE_CENTRAL = 'Parque Central, Paseo del Prado esq. San Rafael, La Habana Vieja';

let backend: FakeSupabase;

const posts = (path: string): FakeRequest[] =>
  backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(path));

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([PICKUP_CORNER]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(STOP_SURCHARGE_CUP));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });
  backend.onPath('/rest/v1/ride_waypoints', (req) =>
    req.method === 'POST' ? json(null, { status: 201 }) : emptyRestResponse(req),
  );
  // A ride with stops is created with them in one call (00773, TG-10).
  backend.onPath('/rest/v1/rpc/create_ride_with_stops', (req) => {
    const { p_ride } = req.body as { p_ride: object };
    return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

it.each([true, false])('keeps automatically priced Moto when a stop quote fails (last used: %s)', async (lastUsed) => {
  if (lastUsed) await AsyncStorage.setItem(lastServiceKey(RIDER.id), 'moto_standard');
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{
      ...TRICICLO_CONFIG, id: slug, slug,
      min_fare_cup: slug === 'moto_standard' ? 1000 : 2500,
    }] : []);
  });
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement));
  await press(await waitFor(() => getByText('Hotel Nacional')));
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  expect(useRideStore.getState().draft.serviceTypeChosen).toBe(false);
  expect(useRideStore.getState().fareEstimate).not.toBeNull();
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', (req) =>
    JSON.stringify(req.body).includes('moto_standard')
      ? json({ message: 'Unavailable' }, { status: 503 }) : json(STOP_SURCHARGE_CUP));
  await act(async () => {
    const store = useRideStore.getState();
    store.addWaypoint();
    store.updateWaypoint(0, 'El Morro', { latitude: 23.15072, longitude: -82.35621 });
  });
  await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
  await waitFor(() => getByText('No pudimos calcular cuánto cuesta la parada. Inténtalo de nuevo.'));
  const state = useRideStore.getState();
  expect(state.draft.serviceType).toBe('moto_standard');
  expect(state.fareEstimate).toBeNull();
  expect(state.allFareEstimates?.auto_standard).toBeTruthy();
  expect(document.querySelector('[aria-label^="Solicitar viaje"]')).toBeNull();
  expect(posts('/rest/v1/rpc/create_ride_with_stops')).toHaveLength(0);
}, 30_000);

/** Moto is the cheapest: it is chosen by itself. */
function pricedVehicles() {
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...TRICICLO_CONFIG, id: slug, slug, min_fare_cup: slug === 'moto_standard' ? 1000 : 2500 }] : []);
  });
}

async function openHotelNacional() {
  await press(await waitFor(() => getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement));
  await press(await waitFor(() => getByText('Hotel Nacional')));
}

it('keeps automatically priced Moto when the stop is chosen on the map and its quote fails', async () => {
  pricedVehicles();
  await renderScreen(HomeScreen);
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  expect(useRideStore.getState().draft.serviceTypeChosen).toBe(false);
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', (req) =>
    JSON.stringify(req.body).includes('moto_standard')
      ? json({ message: 'Unavailable' }, { status: 503 }) : json(STOP_SURCHARGE_CUP));
  await press(getButton('Agregar parada'));
  await press(await waitFor(() => getByText('Elegir en el mapa')));
  await press(await waitFor(() => getButton('Confirmar este punto')));
  await waitFor(() => expect(useRideStore.getState().draft.waypoints[0]?.address).toBe('El Morro'));
  await waitFor(() => getByText('No pudimos calcular cuánto cuesta la parada. Inténtalo de nuevo.'));
  await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
  const state = useRideStore.getState();
  expect(state.draft.serviceType).toBe('moto_standard');
  expect(state.fareEstimate).toBeNull();
  expect(state.allFareEstimates?.triciclo_basico).toBeTruthy();
  expect(document.querySelector('[aria-label^="Solicitar viaje"]')).toBeNull();
  expect(posts('/rest/v1/rpc/create_ride_with_stops')).toHaveLength(0);
  // The stop has a price now, and Moto is still the cheapest.
  backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(STOP_SURCHARGE_CUP));
  await press(getButton(/^Reintentar/));
  await waitFor(() => getButton('Solicitar viaje Moto · 1,164 CUP'));
}, 30_000);

it('another booking does not inherit the vehicle of the one before it', async () => {
  pricedVehicles();
  await renderScreen(HomeScreen);
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  await press(getButton('Cerrar'));
  // Moto has no price this time, and nobody saw one in this booking.
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1];
    if (slug === 'moto_standard') return json({ message: 'Unavailable' }, { status: 503 });
    return restRowsResponse(req, slug ? [{ ...TRICICLO_CONFIG, id: slug, slug, min_fare_cup: 2500 }] : []);
  });
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Triciclo ·/));
  expect(useRideStore.getState().draft.serviceType).toBe('triciclo_basico');
}, 30_000);

/** Every vehicle's price for this trip, by its minimum; one left out has no price. */
function pricesOf(prices: Partial<Record<string, number>>) {
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    const min = prices[slug];
    return min ? restRowsResponse(req, [{ ...TRICICLO_CONFIG, id: slug, slug, min_fare_cup: min }])
      : json({ message: 'Unavailable' }, { status: 503 });
  });
}

const goToCoppelia = () => act(async () => {
  useRideStore.getState().setDropoff('Coppelia, Vedado', { latitude: 23.13896, longitude: -82.38247 });
});

it('another destination chooses the vehicle again: the one shown before is not kept at a higher price', async () => {
  pricesOf({ moto_standard: 1000, triciclo_basico: 2500, auto_standard: 2600, auto_confort: 2700 });
  await renderScreen(HomeScreen);
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  pricesOf({ moto_standard: 9000, triciclo_basico: 2500, auto_standard: 2600, auto_confort: 2700 });
  await goToCoppelia();
  await waitFor(() => getButton('Solicitar viaje Triciclo · 2,500 CUP'));
  const { draft } = useRideStore.getState();
  expect(draft.serviceType).toBe('triciclo_basico');
  expect(draft.serviceTypeChosen).toBe(false);
}, 30_000);

it('the vehicle the rider tapped stays for another destination, whatever it costs', async () => {
  pricesOf({ moto_standard: 1000, triciclo_basico: 2500, auto_standard: 2600, auto_confort: 2700 });
  await renderScreen(HomeScreen);
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  await act(async () => { useRideStore.getState().setServiceType('moto_standard'); });
  pricesOf({ moto_standard: 9000, triciclo_basico: 2500, auto_standard: 2600, auto_confort: 2700 });
  await goToCoppelia();
  await waitFor(() => getButton('Solicitar viaje Moto · 9,000 CUP'));
}, 30_000);

it('the vehicle shown with a price waits for its own answer, even when the last used one answers first', async () => {
  // The last used vehicle has no price for the first trip: Moto is chosen by itself, and shown with its price.
  await AsyncStorage.setItem(lastServiceKey(RIDER.id), 'triciclo_basico');
  pricesOf({ moto_standard: 1000, auto_standard: 2600, auto_confort: 2700 });
  await renderScreen(HomeScreen);
  await openHotelNacional();
  await waitFor(() => getButton(/^Solicitar viaje Moto ·/));
  let answerMoto = () => {};
  const motoAnswers = new Promise<void>((done) => { answerMoto = done; });
  backend.onPath('/rest/v1/service_type_configs', async (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    if (slug === 'moto_standard') { await motoAnswers; return json({ message: 'Unavailable' }, { status: 503 }); }
    return restRowsResponse(req, [{ ...TRICICLO_CONFIG, id: slug, slug, min_fare_cup: 2500 }]);
  });
  await goToCoppelia();
  await waitFor(() => expect(useRideStore.getState().allFareEstimates?.triciclo_basico).toBeTruthy());
  expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');
  expect(document.querySelector('[aria-label^="Solicitar viaje"]')).toBeNull();
  await act(async () => { answerMoto(); });
  await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
  // Its price failed: it stays, without a price, and nothing can be requested by mistake.
  expect(useRideStore.getState().draft.serviceType).toBe('moto_standard');
  expect(document.querySelector('[aria-label^="Solicitar viaje"]')).toBeNull();
  // Priced again, the trip is decided like any other: the failure did not decide it.
  pricesOf({ moto_standard: 9000, triciclo_basico: 2500, auto_standard: 2600, auto_confort: 2700 });
  await press(getButton(/^Reintentar/));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 2,500 CUP'));
}, 30_000);

/** Home → search → "Hotel Nacional" (a popular place) → the direct price. */
async function tripToHotelNacional() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
}

/** "Agregar parada" in the address card → "Parque Central" in "Lugares populares". */
async function addParqueCentral() {
  await press(getButton('Agregar parada'));
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Parque Central'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,414 CUP'));
}

describe('booking a ride with a stop', { timeout: 30_000 }, () => {
  it('"Agregar parada" is next to the addresses, before the vehicles, with its "+" on the same line', async () => {
    await tripToHotelNacional();

    const add = getButton('Agregar parada');
    const firstVehicle = getByText('Triciclo');
    expect(add.compareDocumentPosition(firstVehicle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The destination comes right before it.
    const destination = getByText('Hotel Nacional, Calle O esq. 21, Vedado');
    expect(destination.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // One row: the icon and the words in the same button.
    expect(add.querySelector('[data-icon="Ionicons:add"]')).not.toBeNull();
    expect(add.textContent).toBe('Agregar parada');
    const row = add.querySelector('[data-icon="Ionicons:add"]')!.parentElement!;
    expect(row.style.flexDirection).toBe('row');
    expect(row.style.minHeight).toBe('44px');
  }, 30000);

  it('shows the stop with its name between pickup and destination and books that name', async () => {
    await tripToHotelNacional();
    await addParqueCentral();

    // In the address card, between the pickup and the destination, numbered.
    const stopRow = document.querySelector('[data-testid="booking-stop-1"]') as HTMLElement;
    expect(stopRow).not.toBeNull();
    expect(stopRow.textContent).toContain(PARQUE_CENTRAL);
    expect(stopRow.querySelector(`[aria-label="Parada 1: ${PARQUE_CENTRAL}"]`)).not.toBeNull();
    const destination = getByText('Hotel Nacional, Calle O esq. 21, Vedado');
    expect(stopRow.compareDocumentPosition(destination) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const pickup = getByText('Prado e/ Dragones y San José, Centro Habana');
    expect(pickup.compareDocumentPosition(stopRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector('[data-testid="booking-stops-fare"]')).toBeNull();

    await press(getButton('Solicitar viaje Triciclo · 1,414 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    // The ride and its stop go in one call (00773). The fare is unchanged: the
    // ride goes at the direct fare and the server adds the stop's 164 CUP when
    // it inserts it (00633).
    const created = posts('/rest/v1/rpc/create_ride_with_stops');
    expect(created).toHaveLength(1);
    expect(posts('/rest/v1/rides')).toHaveLength(0);
    expect(posts('/rest/v1/ride_waypoints')).toHaveLength(0);
    const body = created[0]!.body as { p_ride: object; p_waypoints: object[] };
    expect(body.p_ride).toMatchObject({ estimated_fare_cup: 1250 });
    // The stop is saved with its name.
    expect(body.p_waypoints).toEqual([
      expect.objectContaining({ sort_order: 1, address: PARQUE_CENTRAL }),
    ]);
  }, 30000);

  it('removing the stop takes it out of the address card', async () => {
    await tripToHotelNacional();
    await addParqueCentral();

    await press(getButton('Quitar parada 1'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    expect(document.querySelector('[data-testid="booking-stop-1"]')).toBeNull();
    expect(document.querySelector('[data-testid="booking-stops-fare"]')).toBeNull();
  }, 30000);

  it('a stop search left without a pick does not use up a stop', async () => {
    await tripToHotelNacional();

    // Three searches opened and left, as a rider looking around would.
    for (let i = 0; i < 3; i++) {
      await press(getButton('Agregar parada'));
      await waitFor(() => getByText('Lugares populares'));
      await press(getButton('Volver'));
      await waitFor(() => getButton('Agregar parada'));
    }

    await addParqueCentral();
    // A second stop is added after the first, not over it.
    await press(getButton('Agregar parada'));
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Malecón'));
    await waitFor(() => expect(document.querySelector('[data-testid="booking-stop-2"]')).not.toBeNull());

    expect(document.querySelector('[data-testid="booking-stop-1"]')?.textContent).toContain(PARQUE_CENTRAL);
    expect(document.querySelector('[data-testid="booking-stop-2"]')?.textContent).toContain('Malecón y Crespo');
    expect(useRideStore.getState().draft.waypoints.filter((wp) => !wp.address)).toHaveLength(0);

    await press(getButton('Agregar parada'));
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Plaza de la Revolución'));
    await waitFor(() => expect(document.querySelector('[data-testid="booking-stop-3"]')).not.toBeNull());
    expect(document.querySelector('[role="button"][aria-label="Agregar parada"]')).toBeNull();
  }, 30000);
});
