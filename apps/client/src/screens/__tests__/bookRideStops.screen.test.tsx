// ============================================================
// Booking a ride with a stop, on the home screen (TG-87).
//
// Seen on the iOS simulator on 2026-12-06: El Capitolio → Parque Central (a
// stop picked in "Lugares populares") → Línea y G. The address card showed
// only the pickup and the destination; the stop was saved as "Paseo del Prado,
// Habana", without its name; "Agregar parada" sat under every vehicle and the
// passenger counter; and the stop added 164 CUP without a line saying so.
//
// Everything below the screen is real (stores, useRide, rideService, the
// estimate and createRide) against a fake backend that answers over HTTP; the
// server's stop surcharge (preview_stops_surcharge, 00633) answers 164 CUP.
// Only the Mapbox map is left out.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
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
const PARQUE_CENTRAL = 'Parque Central, Paseo del Prado, Habana';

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

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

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

describe('booking a ride with a stop', () => {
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
  }, 30000);

  it('shows the stop with its name in the address card, says what it adds and books it', async () => {
    await tripToHotelNacional();
    await addParqueCentral();

    // In the address card, between the pickup and the destination, numbered.
    const stopRow = document.querySelector('[data-testid="booking-stop-1"]') as HTMLElement;
    expect(stopRow).not.toBeNull();
    expect(stopRow.textContent).toContain(PARQUE_CENTRAL);
    expect(stopRow.querySelector(`[aria-label="Parada 1: ${PARQUE_CENTRAL}"]`)).not.toBeNull();
    const destination = getByText('Hotel Nacional, Calle O esq. 21, Vedado');
    expect(stopRow.compareDocumentPosition(destination) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // The price says what the stop adds, inside the fare shown.
    expect(screenText()).toContain('1,414 CUP');
    expect(screenText()).toContain(`Incluye la parada: +${STOP_SURCHARGE_CUP} CUP`);

    await press(getButton('Solicitar viaje Triciclo · 1,414 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    // The fare is unchanged: the ride goes at the direct fare and the server
    // adds the stop's 164 CUP when it inserts it (00633).
    expect(posts('/rest/v1/rides')).toHaveLength(1);
    expect(posts('/rest/v1/rides')[0]!.body).toMatchObject({ estimated_fare_cup: 1250 });
    // The stop is saved with its name.
    expect(posts('/rest/v1/ride_waypoints')).toHaveLength(1);
    expect(posts('/rest/v1/ride_waypoints')[0]!.body).toEqual([
      expect.objectContaining({ ride_id: RIDE_ID, sort_order: 1, address: PARQUE_CENTRAL }),
    ]);
  }, 30000);

  it('while a stop change is being priced, the line does not pair the new stops with the old amount', async () => {
    await tripToHotelNacional();
    await addParqueCentral();
    expect(screenText()).toContain(`Incluye la parada: +${STOP_SURCHARGE_CUP} CUP`);

    // The server's answer for two stops is held.
    let release: (value: Response) => void = () => {};
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => new Promise<Response>((resolve) => { release = resolve; }));
    await press(getButton('Agregar parada'));
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Malecón'));
    await waitFor(() => expect(document.querySelector('[data-testid="booking-stop-2"]')).not.toBeNull());

    expect(screenText()).not.toContain('Incluye las 2 paradas');
    expect(screenText()).not.toContain('Incluye la parada');

    release(json(300));
    await waitFor(() => expect(screenText()).toContain('Incluye las 2 paradas: +300 CUP'));
  }, 30000);

  it('removing the stop takes it out of the card and the price', async () => {
    await tripToHotelNacional();
    await addParqueCentral();

    await press(getButton('Quitar parada 1'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    expect(document.querySelector('[data-testid="booking-stop-1"]')).toBeNull();
    expect(screenText()).not.toContain('Incluye la parada');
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
  }, 30000);
});
