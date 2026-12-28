// ============================================================
// Adding a stop to a trip in progress that makes it longer than the longest ride
// TriciGo does (TG-397). The 50 km did not count the stops: with two far ones a
// ride passed 200 km and the driver could not finish it.
//
// The real screen, store and services over a fake backend. The map, the routes
// and the address search are left out: the search gives the stop of each case.
// ============================================================

import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, Dimensions } from 'react-native';
import Toast from 'react-native-toast-message';
import { getButton, isDisabled, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { GeoPoint } from '@tricigo/utils';

const chosen = vi.hoisted(() => ({ stop: null as unknown }));
vi.mock('@/components/AddressSearchInput', () => ({
  AddressSearchInput: (props: { onSelect: (address: string, location: GeoPoint) => void; onPickOnMap: () => void }) =>
    createElement('div', null,
      createElement('button', { onClick: () => props.onSelect('Parada', chosen.stop as GeoPoint) }, 'Elegir la parada'),
      createElement('button', { onClick: props.onPickOnMap }, 'Elegir en el mapa')),
}));
vi.mock('@/components/ConfirmLocationScreen', () => ({
  ConfirmLocationScreen: (props: { onClose: () => void }) => createElement('button', { onClick: props.onClose }, 'Cerrar el mapa'),
}));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/hooks/useDriverPosition', () => ({
  useDriverPositionWithCache: () => ({ position: null, isCached: false, cachedAt: null, isStale: false }),
  useDriverPosition: () => null,
}));
vi.mock('@/services/mapbox.service', () => ({ getRouteETA: async () => null }));
vi.mock('@/hooks/useETA', () => ({ useETA: () => ({ etaMinutes: null, etaPhase: null, isCalculating: false }) }));

import { rideService } from '@tricigo/api';
import { RideActiveView } from '@/components/RideActiveView';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

const VARADERO: GeoPoint = { latitude: 23.1557, longitude: -81.2442 };
const NEARBY: GeoPoint = { latitude: 23.1267, longitude: -82.3497 };
const TOO_FAR = 'Con las paradas, el viaje mide más de 50 km, el máximo que hacemos. Quita una parada o elige otra más cercana.';

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE = {
  id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555',
  service_type: 'auto_standard', status: 'in_progress', payment_method: 'cash', ride_mode: 'passenger',
  pickup_location: { latitude: 23.1352, longitude: -82.3597 }, pickup_address: 'El Capitolio',
  dropoff_location: { latitude: 23.1375, longitude: -82.3964 }, dropoff_address: 'Hotel Nacional',
  estimated_fare_cup: 1544, estimated_distance_m: 5000, estimated_duration_s: 600,
  final_fare_cup: null, scheduled_at: null, is_scheduled: false, accepted_at: new Date().toISOString(),
  canceled_at: null, share_token: null, created_at: new Date().toISOString(),
};

let backend: FakeSupabase;
const stopInserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/ride_waypoints'));

beforeEach(async () => {
  vi.spyOn(rideService, 'subscribeToWaypoints').mockReturnValue({ unsubscribe: () => {} } as never);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1844 }));
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
  useRideStore.getState().setActiveRide(RIDE as never);
  useRideStore.getState().setRideWithDriver({ ...RIDE, driver_name: 'QA Auto', vehicle_type: 'auto' } as never);
  useRideStore.getState().setFlowStep('active');
});
afterEach(() => { vi.restoreAllMocks(); });

async function choose(stop: GeoPoint) {
  chosen.stop = stop;
  await renderScreen(RideActiveView);
  await press(getButton('Agregar parada'));
  await press(getButton('Elegir la parada'));
}

it('says why a far stop cannot be added, and leaves the search open for another one', async () => {
  await choose(VARADERO);
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('El viaje es demasiado largo', TOO_FAR));
  expect(screenText()).not.toContain('Confirmar parada');
  expect(stopInserts()).toHaveLength(0);

  chosen.stop = NEARBY;
  await press(getButton('Elegir la parada'));
  await waitFor(() => getButton('Confirmar parada'));
});

// The list of stops loads on its own and can come after the preview (review of #2038, B1). To the
// Cojímar stop alone the ride is 18 km. With the Guanabo stop it already had, 52 km.
describe('a stop the ride already had, unknown to the screen when the new one was chosen', () => {
  const COJIMAR: GeoPoint = { latitude: 23.1597, longitude: -82.296 };
  const GUANABO = { id: 'aaaaaaaa-0000-4000-8000-000000000001', address: 'Guanabo', sort_order: 1, arrived_at: null, departed_at: null, latitude: 23.1716, longitude: -82.1287 };
  let answerStops: (response: Response) => void;

  beforeEach(() => {
    const answer = new Promise<Response>((resolve) => { answerStops = resolve; });
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', async () => (await answer).clone());
  });

  async function chooseCojimar() {
    await choose(COJIMAR);
    await waitFor(() => getButton('Confirmar parada'));
  }
  async function expectRefused() {
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('El viaje es demasiado largo', TOO_FAR));
    expect(stopInserts()).toHaveLength(0);
    // The stop chosen is still there, to change it.
    expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
  }

  it('is counted when it loads before confirming', async () => {
    await chooseCojimar();
    await act(async () => { answerStops(json([GUANABO])); });
    await press(getButton('Confirmar parada'));
    await expectRefused();
  });

  it('is waited for when it has not loaded yet', async () => {
    await chooseCojimar();
    await press(getButton('Confirmar parada'));
    expect(stopInserts()).toHaveLength(0);
    await act(async () => { answerStops(json([GUANABO])); });
    await expectRefused();
  });

  it('adds nothing while the stops cannot be read', async () => {
    await chooseCojimar();
    await act(async () => { answerStops(json({ message: 'boom' }, { status: 500 })); });
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'No pudimos agregar la parada. Inténtalo de nuevo.' })));
    expect(stopInserts()).toHaveLength(0);
  });

  it('does not get in the way of a stop that fits', async () => {
    backend.onPath('/rest/v1/ride_waypoints', (req) => json({ ...(req.body as object), id: 'aaaaaaaa-0000-4000-8000-000000000002' }, { status: 201 }));
    await chooseCojimar();
    await act(async () => { answerStops(json([])); });
    await press(getButton('Confirmar parada'));
    await waitFor(() => expect(stopInserts()).toHaveLength(1));
    expect(stopInserts()[0]!.body).toMatchObject({ sort_order: 1, address: 'Parada' });
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});

// 00834: the server used to save the stop without its surcharge, and the driver drove it for free.
it('says why the company does not pay the stop, and keeps it on screen without adding it', async () => {
  const refusal = 'No se puede agregar la parada. Con ella, el viaje cuesta 7425 CUP y la empresa paga hasta 3000 CUP por viaje.';
  backend.onPath('/rest/v1/ride_waypoints', () => json({ code: 'P0001', message: refusal, details: 'corporate_over_ride_cap', hint: null }, { status: 400 }));
  await choose(NEARBY);
  await waitFor(() => getButton('Confirmar parada'));
  await press(getButton('Confirmar parada'));
  await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('La empresa no la cubre', refusal));
  expect(stopInserts()).toHaveLength(1);
  expect(Toast.show).not.toHaveBeenCalled();
  expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
});

// TG-480: at 200 % the amount left the sheet and «Confirmar» was cut in the middle.
it.each([[1, 'row'], [2, 'column-reverse']])('with text at %s times, the two buttons are in a %s and the cost goes under its label', async (scale, direction) => {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: scale });
  await choose(NEARBY);
  await waitFor(() => getButton('Confirmar parada'));
  const rowOf = (...words: string[]) => {
    let row = getButton('Confirmar parada') as HTMLElement;
    if (!words.includes('Confirmar parada')) row = Array.from(document.querySelectorAll<HTMLElement>('*')).find((e) => e.children.length === 0 && e.textContent === words[0])!;
    while (!words.every((w) => row.textContent!.includes(w))) row = row.parentElement!;
    return getComputedStyle(row);
  };
  expect(rowOf('Confirmar parada', 'Cancelar').flexDirection).toBe(direction);
  expect(rowOf('Distancia adicional', ' km').flexWrap).toBe('wrap');
  expect(rowOf('Tarifa adicional estimada', 'CUP').flexWrap).toBe('wrap');
});

// TG-89 (review of #2128, B1): without the server's answer, the app priced a stop across the bay in a
// straight line. That is the tunnel, which a motorcycle may not take: 1,271 CUP for one that costs 17,481.
describe('a stop across the bay whose cost the server does not answer', () => {
  const CASABLANCA: GeoPoint = { latitude: 23.1436, longitude: -82.3419 };
  const SERVER_RIDE = { ...RIDE, service_type: 'moto_standard', surge_multiplier: 1, estimated_fare_trc: 1544, pickup_lat: 23.1352, pickup_lng: -82.3597, dropoff_lat: 23.1375, dropoff_lng: -82.3964 };
  const NO_COST = 'No pudimos calcular ahora cuánto cuesta la parada.';

  it('has no amount, and has the real one when it is asked for again', async () => {
    useRideStore.getState().setActiveRide({ ...RIDE, service_type: 'moto_standard' } as never);
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_km_rate_cup: 237 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [SERVER_RIDE]));
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ message: 'down' }, { status: 503 }));
    await choose(CASABLANCA);
    await waitFor(() => expect(screenText()).toContain(NO_COST));
    expect(screenText()).not.toContain('Tarifa adicional');
    expect(isDisabled(getButton('Confirmar parada'))).toBe(true);

    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 29.4, extra_fare_cup: 17481, new_total_cup: 18731 }));
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('17,481 CUP'));
    expect(screenText()).not.toContain(NO_COST);
    expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
  });

  // Review of #2128, R1: the answer of a stop given up turned the "calculating" of the next one off.
  it('does not take the answer of a stop given up for the one of the next', async () => {
    const answers: ((response: Response) => void)[] = [];
    const down = () => json({ message: 'down' }, { status: 503 });
    const answer = (k: number, response: Response) => act(async () => { answers[k]!(response); await new Promise((done) => { setTimeout(done, 50); }); });
    useRideStore.getState().setActiveRide({ ...RIDE, service_type: 'moto_standard' } as never);
    backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_km_rate_cup: 237 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [SERVER_RIDE]));
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => new Promise<Response>((resolve) => { answers.push(resolve); }));
    const asked = (n: number) => waitFor(() => expect(answers).toHaveLength(n));
    await choose(CASABLANCA);
    await asked(1);
    await answer(0, down());
    await waitFor(() => expect(screenText()).toContain(NO_COST));
    await press(getButton('Reintentar'));
    await asked(2);

    // Given up: nothing is being worked out any more.
    await press(getButton('Cancelar'));
    expect(screenText()).not.toContain('Calculando costo adicional');

    // The next stop is asked for, and asked for again; then the answer of the first one arrives.
    await press(getButton('Elegir la parada'));
    await asked(3);
    await answer(2, down());
    await waitFor(() => expect(screenText()).toContain(NO_COST));
    await press(getButton('Reintentar'));
    await asked(4);
    await answer(1, json({ extra_distance_km: 1, extra_fare_cup: 111, new_total_cup: 1655 }));
    expect(isDisabled(getButton('Confirmar parada'))).toBe(true);
    expect(screenText()).not.toContain('111 CUP');
    await answer(3, json({ extra_distance_km: 29.4, extra_fare_cup: 17481, new_total_cup: 18731 }));
    await waitFor(() => expect(screenText()).toContain('17,481 CUP'));
    expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
  });
});

// Third round, B1: the phone made its own sum with the stops it knew. While the one at El Morro was
// loading, it said 163 CUP for a stop at the Cathedral that adds 3,085.
it('has no price while neither the stops nor the cost come, and the server\'s when it answers', async () => {
  const trip = { service_type: 'triciclo_basico', pickup_location: { latitude: 23.14555, longitude: -82.35868 }, dropoff_location: { latitude: 23.115, longitude: -82.35 } };
  useRideStore.getState().setActiveRide({ ...RIDE, ...trip } as never);
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => new Promise<Response>(() => {}));
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, [{ per_km_rate_cup: 295 }]));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...RIDE, ...trip, estimated_fare_trc: 1544, surge_multiplier: 1, pickup_lat: 23.14555, pickup_lng: -82.35868, dropoff_lat: 23.115, dropoff_lng: -82.35 }]));
  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ message: 'down' }, { status: 503 }));
  await choose({ latitude: 23.14118, longitude: -82.35193 });
  await waitFor(() => getButton('Confirmar parada'));
  expect(screenText()).toContain('No pudimos calcular ahora cuánto cuesta la parada.');
  expect(screenText()).not.toContain('Tarifa adicional');
  expect(isDisabled(getButton('Confirmar parada'))).toBe(true);
  await press(getButton('Confirmar parada'));
  expect(stopInserts()).toHaveLength(0);

  backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => json({ extra_distance_km: 5.2, extra_fare_cup: 3085, new_total_cup: 19000 }));
  await press(getButton('Reintentar'));
  await waitFor(() => expect(screenText()).toContain('3,085 CUP'));
  expect(isDisabled(getButton('Confirmar parada'))).toBe(false);
});

// Third round, R1: the search was left for the map, and the cost of the stop left behind closed it.
describe('the cost of a stop left behind for the map', () => {
  let answer: () => Promise<void>;
  beforeEach(async () => {
    let send!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/estimate_waypoint_surcharge_preview', () => new Promise<Response>((resolve) => { send = resolve; }));
    answer = () => act(async () => { send(json({ extra_distance_km: 2, extra_fare_cup: 300, new_total_cup: 1844 })); await new Promise((done) => { setTimeout(done, 50); }); });
    await choose(NEARBY);
    await waitFor(() => expect(send).toBeDefined());
    await press(getButton('Elegir en el mapa'));
  });
  const noQuestion = () => expect(screenText()).not.toContain('¿Agregar esta parada?');

  it('leaves the map open, and asks nothing when it is closed', async () => {
    await answer();
    getButton('Cerrar el mapa');
    await press(getButton('Cerrar el mapa'));
    noQuestion();
  });

  it('asks nothing after the map is canceled', async () => {
    await press(getButton('Cerrar el mapa'));
    await answer();
    noQuestion();
    await press(getButton('Agregar parada'));
    noQuestion();
    expect(screenText()).not.toContain('Calculando costo adicional');
  });
});
