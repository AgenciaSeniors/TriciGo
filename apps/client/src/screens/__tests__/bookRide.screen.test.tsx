// ============================================================
// Rider booking, end to end on the home screen (app/(tabs)/index.tsx): TG-45.
//
// A signed-in rider opens the search, picks a destination, sees the price the
// pricing config gives and asks for the ride, which goes to the server as an
// INSERT into rides. The screen then waits for a driver. If the server refuses
// the ride, the rider stays on the review and reads why.
//
// Everything below the screen is real: the stores, useRide, rideService (the
// estimate and createRide) and the reverse geocoding, against a fake backend
// that answers over HTTP. Only the Mapbox map is left out: it needs a device,
// and booking does not depend on it. Nothing leaves the machine and no SMS is
// sent: the session is started in the fake backend, not by a login code.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { AccessibilityInfo, Animated, AppState, findNodeHandle, UIManager } from 'react-native';
import * as Notifications from 'expo-notifications';
import Toast from 'react-native-toast-message';
import { flush, getButton, getByText, getField, holdAndRelease, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import * as Location from 'expo-location';
import { tr } from '@tricigo/screen-test/i18n';
import { configureMotion, resetMotionForTests, startMotion } from '@tricigo/ui/motion';
import type { Ride } from '@tricigo/types';
import { i18n } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useRideInit } from '@/hooks/useRide';
import { useNotificationSetup } from '@/hooks/useNotifications';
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

// The triciclo fare config. The trip below is short, so the price is the
// minimum fare: 1,250 CUP. A screen that ignored the server's config would
// show something else.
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

// The rider stands at El Capitolio (the fake GPS); this is the corner the
// server knows there.
const PICKUP_CORNER = { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' };

let backend: FakeSupabase;

function rideInserts(): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  // Anything the test does not name: an empty table, an RPC with no result.
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([PICKUP_CORNER]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [TRICICLO_CONFIG] : []),
  );
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: false });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Home → the destination search, open. */
async function openDestinationSearch() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));

  // The search bar is a Pressable with the search role.
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
}

/** Home → search → "Hotel Nacional" (a popular place) → the price for a triciclo. */
async function reviewTripToHotelNacional(price: string | RegExp = 'Solicitar viaje Triciclo · 1,250 CUP') {
  await openDestinationSearch();

  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton(price));
}

describe('rider books a ride from the home screen', { timeout: 30_000 }, () => {
  it.each([true, false])('labels a 1.2 km minimum fare without a per-km quotient (flag %s)', async (minApplied) => {
    await reviewTripToHotelNacional();
    const estimate = useRideStore.getState().fareEstimate!;
    await act(async () => {
      useRideStore.getState().setFare('triciclo_basico', {
        ...estimate, estimated_distance_m: 1200, estimated_fare_cup: 1250,
        min_fare_cup: 1250, min_fare_applied: minApplied,
      });
    });
    expect(screenText()).toContain('1.2 km');
    expect(screenText()).toContain('Se aplicó la tarifa mínima');
    expect(screenText()).not.toContain('CUP por km');
  });

  it('says nothing about the minimum above it, and shows no price per km (TG-106)', async () => {
    await reviewTripToHotelNacional();
    const estimate = useRideStore.getState().fareEstimate!;
    await act(async () => {
      useRideStore.getState().setFare('triciclo_basico', {
        ...estimate, estimated_distance_m: 3200, estimated_fare_cup: 1800,
        min_fare_cup: 1250, min_fare_applied: false,
      });
    });
    expect(screenText()).not.toContain('CUP por km');
    expect(screenText()).not.toContain('Se aplicó la tarifa mínima');
  });

  it('a vehicle row sinks under the finger and is still chosen (TG-457)', async () => {
    vi.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
    configureMotion({ device: { os: 'android', totalMemory: 6 * 1024 ** 3, apiLevel: 34, yearClass: null }, slowOpenings: 0 });
    await act(async () => { startMotion(); });
    try {
      await reviewTripToHotelNacional();
      const row = Array.from(document.querySelectorAll<HTMLElement>('[role="button"]')).filter((el) => el.textContent?.startsWith('Auto'))[0]!;
      const timing = vi.spyOn(Animated, 'timing');
      await holdAndRelease(row);
      const scales = timing.mock.calls.map(([, config]) => (config as { toValue: number }).toValue);
      expect(scales).toEqual(expect.arrayContaining([0.97, 1]));
      expect(useRideStore.getState().draft.serviceType).toBe('auto_standard');
      timing.mockRestore();
    } finally {
      resetMotionForTests();
    }
  });

  // The other tests leave the search before the first retry (600 ms) unless the
  // machine is loaded, so this one stays in it until both retries ran.
  it('asks for the keyboard again while the search field keeps the focus and no keyboard came up', async () => {
    await openDestinationSearch();

    const sendCommand = vi.mocked(UIManager.dispatchViewManagerCommand);
    await waitFor(() => expect(sendCommand).toHaveBeenCalledTimes(2));

    const field = document.activeElement as HTMLInputElement;
    expect(field.tagName).toBe('INPUT');
    const tag = findNodeHandle(field as never);
    expect(tag).toEqual(expect.any(Number));
    // Only "focus", and to that field: a blur would close a keyboard on its way (R7-01).
    expect(sendCommand.mock.calls).toEqual([
      [tag, 'focus', []],
      [tag, 'focus', []],
    ]);
  }, 30000);

  it('picks a destination, sees the price and asks for the ride', async () => {
    await reviewTripToHotelNacional();

    expect(screenText()).toContain('Calle O esq. 21, Vedado');
    expect(screenText()).toContain('Tarifa estimada');
    expect(screenText()).toContain('1,250 CUP');
    // The pickup comes from the server's corner for the GPS point, not raw coordinates.
    await waitFor(() => expect(screenText()).toContain('Prado'));
    expect(screenText()).not.toMatch(/23\.1352\d*, -82\.3597/);

    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));

    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({
      customer_id: RIDER.id,
      service_type: 'triciclo_basico',
      payment_method: 'cash',
      estimated_fare_cup: 1250,
      // TG-87: a popular place keeps its name before its street.
      dropoff_address: 'Hotel Nacional, Calle O esq. 21, Vedado',
      ride_mode: 'passenger',
      status: 'searching',
    });
    expect((rideInserts()[0]!.body as { pickup_address: string }).pickup_address).toContain('Prado');
    expect(useRideStore.getState().flowStep).toBe('searching');
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  }, 30000);

  it('a ride the server refuses keeps the rider on the review, with the reason', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      return json(
        {
          code: 'P0001',
          message: 'La tarifa supera el máximo para este viaje. Vuelve a calcularla.',
          details: 'fare_above_ceiling',
          hint: null,
        },
        { status: 400 },
      );
    });
    await reviewTripToHotelNacional();

    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          text2: expect.stringContaining('La tarifa supera el máximo para este viaje'),
        }),
      ),
    );

    expect(rideInserts()).toHaveLength(1);
    expect(useRideStore.getState().flowStep).toBe('selecting');
    expect(screenText()).not.toContain('Buscando conductor cercano…');
    // The rider can try again from the same screen.
    expect(getButton('Solicitar viaje Triciclo · 1,250 CUP')).toBeTruthy();
  }, 30000);

  // TG-247: a city that exists but is not active (00238) is refused with
  // P0001 "city_not_active". The rider reads it plainly, in their language,
  // and keeps the draft.
  describe.each([
    { lng: 'es', text: 'Todavía no hay viajes en esta ciudad.' },
    { lng: 'en', text: 'There are no rides in this city yet.' },
    { lng: 'pt', text: 'Ainda não há viagens nesta cidade.' },
  ])('a city that is not active ($lng)', ({ lng, text }) => {
    it('says so plainly and keeps the draft', async () => {
      backend.onPath('/rest/v1/rides', (req) => {
        if (req.method !== 'POST') return emptyRestResponse(req);
        return json(
          { code: 'P0001', message: 'city_not_active', details: null, hint: 'The requested ride city is currently disabled by the operator.' },
          { status: 400 },
        );
      });
      await reviewTripToHotelNacional();
      const request = getButton('Solicitar viaje Triciclo · 1,250 CUP');
      await act(async () => { await i18n.changeLanguage(lng); });

      await press(request);
      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: text })),
      );

      expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain('city_not_active');
      expect(rideInserts()).toHaveLength(1);
      const state = useRideStore.getState();
      expect(state.flowStep).toBe('selecting');
      expect(state.draft.dropoff?.address).toContain('Hotel Nacional');
      expect(state.draft.pickup).toBeTruthy();
      expect(state.draft.serviceType).toBe('triciclo_basico');
      expect(screenText()).not.toContain('Buscando conductor cercano…');
    }, 30000);
  });

  it('a request that never reaches the server still reads as no connection', async () => {
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      throw new TypeError('Network request failed');
    });
    await reviewTripToHotelNacional();

    await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: expect.stringContaining('Sin conexión') })),
    );
    expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain('Todavía no hay viajes');
  }, 30000);

  it('a zone minimum (00725) sets the price, is named under it and goes to the server', async () => {
    // The rider stands at the airport's Terminal 3. The fake backend has no
    // geography: it answers this route with a zone minimum for the triciclo, as
    // get_zone_fare_minimums would for a ride that leaves the airport (in
    // production the airport has Auto and Confort rows). Another pickup than the
    // tests above also keeps the estimate's 20 s request cache out of the way.
    (Location as unknown as { setFakeLocation: (lat: number, lng: number) => void }).setFakeLocation(22.9972, -82.407);
    backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
      json([{ service_type: 'triciclo_basico', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }]),
    );
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
    await waitFor(() => getByText('Lugares populares'));
    await press(getByText('Hotel Nacional'));
    await waitFor(() => getButton('Solicitar viaje Triciclo · 24,500 CUP'));

    expect(screenText()).toContain('Tarifa mínima de zona: Aeropuerto José Martí');
    expect(screenText()).not.toContain('Se aplicó la tarifa mínima');
    expect(screenText()).not.toContain('CUP por km');
    const zoneCalls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_zone_fare_minimums'));
    expect(zoneCalls.length).toBeGreaterThanOrEqual(1);
    expect(zoneCalls[0]!.body).toMatchObject({ p_pickup_lat: 22.9972, p_pickup_lng: -82.407 });

    await press(getButton('Solicitar viaje Triciclo · 24,500 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({ service_type: 'triciclo_basico', estimated_fare_cup: 24500 });
  }, 30000);

  const auto = { slug: 'auto_standard', name: 'Auto', amount: 24500, label: '24,500 CUP' };
  const confort = { slug: 'auto_confort', name: 'Confort', amount: 29400, label: '29,400 CUP' };

  it.each([
    { from: auto, to: confort, lat: 22.9981 },
    { from: confort, to: auto, lat: 22.9992 },
  ])('sends the airport price shown after switching from $from.name to $to.name (TG-36)', async ({ from, to, lat }) => {
    // Distinct pickups isolate the route cache. Only the two passenger cars have zone floors.
    (Location as unknown as { setFakeLocation: (lat: number, lng: number) => void }).setFakeLocation(lat, -82.407);
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ ...TRICICLO_CONFIG, slug }] : []);
    });
    backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
      json([auto, confort].map(({ slug, amount }) => ({
        service_type: slug, min_fare_cup: amount, zone_name: 'Aeropuerto José Martí',
      }))),
    );

    await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, from.slug);
    await reviewTripToHotelNacional(`Solicitar viaje ${from.name} · ${from.label}`);
    expect(screenText()).toContain('Tarifa mínima de zona: Aeropuerto José Martí');

    await press(getByText(to.name).closest('[role="button"]') as HTMLElement);
    const confirm = await waitFor(() => getButton(`Solicitar viaje ${to.name} · ${to.label}`));
    expect(screenText()).toContain('Tarifa mínima de zona: Aeropuerto José Martí');
    expect(rideInserts()).toHaveLength(0);
    await press(confirm);
    await waitFor(() => getByText('Buscando conductor cercano…'));
    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({
      service_type: to.slug, ride_mode: 'passenger', estimated_fare_cup: to.amount,
    });
  });

  // TG-117: a delivery and its package details go to the server in ONE request
  // (create_ride_with_delivery, 00733). As two requests, a lost answer to the
  // first left a delivery without details, which no driver is ever offered.
  /** The delivery form filled in on the review, with the vehicles and fares a delivery needs.
   *  Returns the request button. The answer of create_ride_with_delivery is the caller's. */
  async function fillDelivery(price: string | RegExp = 'Solicitar viaje Triciclo · 1,250 CUP') {
    // The same fare config for every vehicle a delivery can use.
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ ...TRICICLO_CONFIG, slug }] : []);
    });
    // One motorcycle that takes small packages is available.
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{
      vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 40, max_height_cm: 40,
      accepted_categories: ['documentos', 'paquete_pequeno', 'alimentos'], available_count: 1,
    }]));
    // The old second request, answered, so the old code reaches the search and
    // fails on the one-request check below rather than on a missing handler.
    backend.onPath('/rest/v1/delivery_details', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      return json({ ...(req.body as object), id: '44444444-4444-4444-8444-444444444444' }, { status: 201 });
    });
    await reviewTripToHotelNacional(price);

    await press(getButton(/^Mensajería/));
    await waitFor(() => getByText('Datos del envío'));
    await press(getButton('Moto'));
    await typeInto(getField('Nombre'), 'Ana Pérez');
    await typeInto(getField('Teléfono del destinatario'), '+5355551234');
    await typeInto(getField('Descripción del paquete'), 'Un sobre con papeles');
    await typeInto(getField('Peso estimado (kg)'), '1,5');
    return waitFor(() => getButton(/^Solicitar/));
  }

  it('a delivery goes to the server in one request, with its package details', async () => {
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
      const { p_ride } = req.body as { p_ride: Record<string, unknown> };
      return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
    });
    backend.onPath('/rest/v1/rpc/get_delivery_details_for_ride', () =>
      json([{ ride_id: RIDE_ID, package_description: 'Un sobre con papeles', recipient_name: 'Ana Pérez' }]));
    const request = await fillDelivery();
    await press(request);
    // TG-107: a delivery searches as a delivery, with what goes and to whom.
    await waitFor(() => getByText('Buscando quién lleve tu paquete…'));
    await waitFor(() => expect(screenText()).toContain('Paquete: Un sobre con papeles'));
    const searching = screenText();
    expect(searching).toContain('Para: Ana Pérez');
    expect(searching).toContain('Paquete en camino');
    expect(searching).not.toContain('En viaje');
    expect(getButton('Cancelar envío')).toBeTruthy();
    expect(searching).not.toContain('Cancelar viaje');

    const calls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({
      p_ride: { customer_id: RIDER.id, ride_mode: 'cargo', status: 'searching' },
      p_delivery: {
        recipient_name: 'Ana Pérez',
        recipient_phone: '+5355551234',
        package_description: 'Un sobre con papeles',
        // "1,5" typed in the form (TG-9's deliveryAmount reads the comma).
        estimated_weight_kg: 1.5,
        // No category picked: NULL, which every vehicle matches (as before).
        package_category: null,
      },
    });
    // No second request that a lost answer could leave unsent.
    expect(rideInserts()).toHaveLength(0);
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/delivery_details'))).toHaveLength(0);
    expect(Toast.show).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  }, 30000);

  it('a delivery from the airport shows and sends its vehicle price, not the zone minimum (00725)', async () => {
    // Another pickup than the zone test above: the estimate keeps each route's answers for 20 s.
    (Location as unknown as { setFakeLocation: (lat: number, lng: number) => void }).setFakeLocation(22.9975, -82.4073);
    backend.onPath('/rest/v1/rpc/get_zone_fare_minimums', () =>
      json([{ service_type: 'moto_standard', min_fare_cup: 24500, zone_name: 'Aeropuerto José Martí' }]));
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
      const { p_ride } = req.body as { p_ride: Record<string, unknown> };
      return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
    });
    const request = await fillDelivery(/^Solicitar viaje Triciclo/);

    // The moto of a passenger pays the minimum; the same moto with a package does not.
    const quote = useRideStore.getState().allFareEstimates!.moto_standard!;
    const own = quote.delivery_estimate!.estimated_fare_cup;
    expect(quote.estimated_fare_cup).toBe(24500);
    expect(own).toBeLessThan(24500);
    expect(request.textContent).toContain(own.toLocaleString('en-US'));
    expect(getButton(/^Mensajería/).textContent).toContain(own.toLocaleString('en-US'));
    expect(screenText()).not.toContain('Tarifa mínima de zona');

    await press(request);
    await waitFor(() => getByText('Buscando quién lleve tu paquete…'));
    const [call] = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'));
    expect((call!.body as { p_ride: object }).p_ride).toMatchObject({ ride_mode: 'cargo', estimated_fare_cup: own });
  }, 30000);

  it('package details the server refuses leave nothing behind, and the rider reads why', async () => {
    const SENTENCE = 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.';
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () =>
      json({ code: '22P02', message: SENTENCE, details: 'delivery_details_invalid', hint: 'invalid input' }, { status: 400 }));
    const request = await fillDelivery();
    await press(request);

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: SENTENCE })),
    );
    expect(screenText()).not.toContain('Buscando quién lleve tu paquete…');
    // Nothing to cancel: the function rolled the ride back with its details.
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'))).toHaveLength(0);
    expect(rideInserts()).toHaveLength(0);
  }, 30000);

  // Cross-review R2: the special instructions have the API's limit, 1000
  // characters. The field stops there; if more gets in anyway (pasted, an old
  // build), the rider reads which field, and nothing is sent.
  it('the special instructions stop at 1000 characters, and past them the rider reads why', async () => {
    backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
      const { p_ride } = req.body as { p_ride: Record<string, unknown> };
      return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
    });
    await fillDelivery();
    const field = getField('Instrucciones especiales (opcional)') as HTMLInputElement;
    expect(field.maxLength).toBe(1000);

    await typeInto(field, 'x'.repeat(1001));
    await press(await waitFor(() => getButton(/^Solicitar/)));

    await waitFor(() =>
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text2: 'Las instrucciones especiales pueden tener hasta 1000 caracteres.' })),
    );
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/create_ride_with_delivery'))).toHaveLength(0);
    expect(screenText()).not.toContain('Buscando conductor cercano…');
  }, 30000);

  // Cross-review round 3, R1: both reasons came in Spanish whatever the language.
  describe.each([
    {
      lng: 'en',
      title: 'The delivery could not be created',
      tooLong: 'The special instructions can be up to 1000 characters long.',
      refused: 'The delivery details could not be saved. Check the package and the recipient.',
    },
    {
      lng: 'pt',
      title: 'Não foi possível criar a entrega',
      tooLong: 'As instruções especiais podem ter até 1000 caracteres.',
      refused: 'Não foi possível salvar os dados da entrega. Revise o pacote e o destinatário.',
    },
  ])('a delivery in $lng', ({ lng, title, tooLong, refused }) => {
    // The form is filled in Spanish (the helper finds its fields by their
    // Spanish texts) and the app switches before the request.
    const switchLanguage = () => act(async () => { await i18n.changeLanguage(lng); });

    it('instructions past the limit: the reason is in that language', async () => {
      const request = await fillDelivery();
      await typeInto(getField('Instrucciones especiales (opcional)'), 'x'.repeat(1001));
      await switchLanguage();
      await press(request);

      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: title, text2: tooLong })),
      );
    }, 30000);

    it('details the server refuses: the reason is in that language', async () => {
      backend.onPath('/rest/v1/rpc/create_ride_with_delivery', () => json({
        code: '22P02',
        message: 'No se pudieron guardar los datos del envío. Revisa el paquete y el destinatario.',
        details: 'delivery_details_invalid',
        hint: 'invalid input',
      }, { status: 400 }));
      const request = await fillDelivery();
      await switchLanguage();
      await press(request);

      await waitFor(() =>
        expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: title, text2: refused })),
      );
    }, 30000);
  });
});

describe('guest booking in the rider app', { timeout: 30_000 }, () => {
  const rider = { ns: 'rider' };
  const label = (key: string) => tr('guest_ride.' + key, rider);
  const request = /Solicitar viaje Triciclo/;

  it('keeps ordinary booking unchanged while the flag is off', async () => {
    await reviewTripToHotelNacional(request);
    expect(screenText()).not.toContain(label('guest'));
    await press(getButton(request));
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(rideInserts()[0]!.body).not.toHaveProperty('requester_rides_along');
    expect(rideInserts()[0]!.body).not.toHaveProperty('passenger_phone');
  });

  it('validates and submits the guest contact only in immediate passenger mode', async () => {
    useRideStore.setState({ guestRidesEnabled: true });
    await reviewTripToHotelNacional(request);
    await press(getButton(label('guest')));
    await typeInto(getField(label('name')), '  Mara   Prueba  ');
    await typeInto(getField(label('phone')), '+51234567');
    await press(getButton(request));
    expect(rideInserts()).toHaveLength(0);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: label('invalid_phone') }));

    await typeInto(getField(label('phone')), '5 000 0100');
    // The booking button ignores a second tap within one second.
    const now = Date.now;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + 1_000);
    try {
      await press(getButton(request));
    } finally {
      clock.mockRestore();
    }
    await waitFor(() => expect(rideInserts()).toHaveLength(1));
    expect(rideInserts()[0]!.body).toMatchObject({
      requester_rides_along: false, passenger_name: 'Mara Prueba', passenger_phone: '+5350000100',
    });
    expect(rideInserts()[0]!.path).not.toContain('passenger_phone');
  });

  it('discovers both rides with guest booking off and cancels the selected ID only', async () => {
    const guestId = '44444444-4444-4444-8444-444444444444';
    const own = {
      id: RIDE_ID, customer_id: RIDER.id, status: 'searching', service_type: 'triciclo_basico',
      dropoff_address: 'Destino propio', estimated_fare_cup: 1250, payment_method: 'cash',
      pickup_location: { latitude: 23.1352, longitude: -82.3597 },
      dropoff_location: { latitude: 23.1426, longitude: -82.381 },
      created_at: new Date().toISOString(), ride_mode: 'passenger',
    } as Ride;
    const guest: Ride = { ...own, id: guestId, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    backend.onPath('/rest/v1/rpc/cancel_ride', (req) => {
      const ride = (req.body as { p_ride_id: string }).p_ride_id === guestId ? guest : own;
      ride.status = 'canceled';
      return json({ success: true, status: 'canceled' });
    });
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('id=eq.' + guestId)) return restRowsResponse(req, [guest]);
      if (req.path.includes('id=eq.' + own.id)) return restRowsResponse(req, [own]);
      return restRowsResponse(req, (req.path.includes('limit=1') ? [own] : [own, guest])
        .filter((ride) => ride.status !== 'canceled'));
    });
    useAuthStore.setState({ isInitialized: true });
    function HomeWithWatcher() {
      useRideInit();
      return <HomeScreen />;
    }

    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(new RegExp(label('guest_ride'))));
    own.dropoff_address = 'Destino propio actualizado';
    await waitFor(() => expect(screenText()).toContain(own.dropoff_address), 7000);
    const heartbeats = backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/touch_searching_ride'));
    expect(heartbeats.map((req) => req.body)).toEqual(expect.arrayContaining([
      { p_ride_id: own.id }, { p_ride_id: guestId },
    ]));
    await press(getButton(new RegExp(label('guest_ride'))));
    expect(useRideStore.getState().selectedRideId).toBe(guestId);
    // TG-114: a search is canceled from the app's own sheet, not an Alert.
    await press(getButton(tr('ride.cancel_ride', rider)));
    await press(await waitFor(() => getButton(tr('ride.cancel_search_confirm', rider))));
    await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(own.id));
    expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))?.body)
      .toMatchObject({ p_ride_id: guestId });
    expect(screenText()).not.toContain(label('guest_ride'));
    await press(getButton(tr('ride.cancel_ride', rider)));
    await press(await waitFor(() => getButton(tr('ride.cancel_search_confirm', rider))));
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))
      .map((req) => (req.body as { p_ride_id: string }).p_ride_id)).toEqual([guestId, own.id]);
  });

  // TG-10 review v2: the rider has a ride and books another, or opens one from its notification.
  const SECOND_ID = '55555555-5555-4555-8555-555555555555';
  const GUEST_ID = '44444444-4444-4444-8444-444444444444';
  function ownRide(): Ride {
    return {
      id: RIDE_ID, customer_id: RIDER.id, status: 'searching', service_type: 'triciclo_basico',
      dropoff_address: 'Destino propio', estimated_fare_cup: 1250, payment_method: 'cash',
      pickup_location: { latitude: 23.1352, longitude: -82.3597 },
      dropoff_location: { latitude: 23.1426, longitude: -82.381 },
      created_at: new Date().toISOString(), ride_mode: 'passenger',
    } as Ride;
  }
  function HomeWithWatcher() {
    useRideInit();
    return <HomeScreen />;
  }
  const ridesReads = () => backend.requests
    .filter((req) => req.method === 'GET' && req.path.startsWith('/rest/v1/rides')).length;

  /** The rider's own ride is searching, the switch is on, and they tap "Pedir otro viaje". */
  async function openSecondBooking() {
    const listeners: Array<(state: string) => void> = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (state: string) => void) => {
      listeners.push(listener);
      return { remove: () => {} };
    }) as never);
    const own = ownRide();
    const booked: Ride[] = [];
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: true }]));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') {
        const ride = { ...(req.body as Ride), id: SECOND_ID, created_at: new Date().toISOString() };
        booked.push(ride);
        return json(ride, { status: 201 });
      }
      const rows = [own, ...booked];
      const byId = rows.filter((ride) => req.path.includes('id=eq.' + ride.id));
      if (byId.length) return restRowsResponse(req, byId);
      return restRowsResponse(req, req.path.includes('limit=1') ? [own] : rows);
    });
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(label('book_another')), 15_000);
    await press(getButton(label('book_another')));
    expect(useRideStore.getState().flowStep).toBe('selecting');
    return { own, booked, listeners };
  }

  it('keeps the second booking open while the first ride is followed, and books it (review v2, B1)', async () => {
    const { own, booked, listeners } = await openSecondBooking();
    // The one-ride watcher looked the ride up again 20 s later, and on coming back to the app.
    const now = Date.now;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + 21_000);
    try {
      const before = ridesReads();
      await waitFor(() => expect(ridesReads()).toBeGreaterThan(before), 15_000);
      await act(async () => { listeners.forEach((listener) => listener('background')); });
      await act(async () => { listeners.forEach((listener) => listener('active')); });
      const back = ridesReads();
      await waitFor(() => expect(ridesReads()).toBeGreaterThan(back), 15_000);
      await flush();
    } finally {
      clock.mockRestore();
    }
    expect(useRideStore.getState().flowStep).toBe('selecting');
    expect(useRideStore.getState().activeRide).toBeNull();

    // The form is still there, with the destination search open, and the second ride goes through.
    await waitFor(() => getByText('Lugares populares'), 15_000);
    await press(getByText('Hotel Nacional'));
    await waitFor(() => getButton(request), 15_000);
    await typeInto(getField(label('name')), 'Mara Prueba');
    await typeInto(getField(label('phone')), '5 000 0100');
    await press(getButton(request));
    await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(SECOND_ID), 15_000);
    expect(booked).toHaveLength(1);
    expect(booked[0]).toMatchObject({ requester_rides_along: false, passenger_name: 'Mara Prueba' });
    const read = ridesReads();
    await waitFor(() => expect(ridesReads()).toBeGreaterThan(read), 15_000);
    await flush();
    expect(Object.keys(useRideStore.getState().activeRidesById).sort()).toEqual([own.id, SECOND_ID].sort());
    expect(useRideStore.getState().selectedRideId).toBe(SECOND_ID);
  }, 60_000);

  it('tells the rider once when the ride not on screen gets a driver (review v2, R1)', async () => {
    const { own } = await openSecondBooking();
    const assigned = tr('ride.driver_assigned', rider);
    const said = () => vi.mocked(Toast.show).mock.calls.filter(([options]) => options?.text1 === assigned);
    const told = () => vi.mocked(Notifications.scheduleNotificationAsync).mock.calls
      .filter(([request]) => (request.content.data as { ride_id?: string } | undefined)?.ride_id === own.id);
    const read = ridesReads();
    await waitFor(() => expect(ridesReads()).toBeGreaterThan(read), 15_000);
    Object.assign(own, {
      status: 'accepted', driver_id: '66666666-6666-4666-8666-666666666666', updated_at: new Date().toISOString(),
    });
    await waitFor(() => expect(said()).toHaveLength(1), 15_000);
    const after = ridesReads();
    await waitFor(() => expect(ridesReads()).toBeGreaterThan(after + 1), 15_000);
    await flush();
    expect(said()).toHaveLength(1);
    expect(told()).toHaveLength(1);
    expect(useRideStore.getState().flowStep).toBe('selecting');
  }, 60_000);

  it('opens a guest ride from its notification with the switch off, before both rides are read (review v2, B2)', async () => {
    const own = ownRide();
    const guest: Ride = { ...own, id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    let release = () => {};
    const bothHeld = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', async (req) => {
      if (req.path.includes('id=eq.' + GUEST_ID)) return restRowsResponse(req, [guest]);
      if (req.path.includes('id=eq.' + own.id)) return restRowsResponse(req, [own]);
      if (req.path.includes('limit=1')) return restRowsResponse(req, [own]);
      await bothHeld;
      return restRowsResponse(req, [own, guest]);
    });
    useAuthStore.setState({ isInitialized: true });
    function App() {
      useRideInit();
      useNotificationSetup(RIDER.id);
      return <HomeScreen />;
    }
    try {
      await renderScreen(App);
      await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(own.id), 15_000);
      const tap = vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.lastCall?.[0];
      await act(async () => {
        tap?.({ notification: { request: { content: { data: { type: 'ride', ride_id: GUEST_ID } } } } } as never);
      });
      await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(GUEST_ID), 15_000);
    } finally {
      release();
    }
    await waitFor(() => expect(Object.keys(useRideStore.getState().activeRidesById).sort())
      .toEqual([own.id, GUEST_ID].sort()), 15_000);
    await flush();
    expect(useRideStore.getState().selectedRideId).toBe(GUEST_ID);
    expect(useRideStore.getState().activeRide?.id).toBe(GUEST_ID);
  }, 60_000);

  it('opens the rating of a finished own ride from its notification with the switch off, before the rides are read (review v8, B1)', async () => {
    const own: Ride = { ...ownRide(), status: 'completed', updated_at: new Date().toISOString() };
    const guest: Ride = { ...ownRide(), id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    let release = () => {};
    const listsHeld = new Promise<void>((resolve) => { release = resolve; });
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', async (req) => {
      if (req.path.includes('id=eq.' + own.id)) return restRowsResponse(req, [own]);
      if (req.path.includes('id=eq.' + GUEST_ID)) return restRowsResponse(req, [guest]);
      // Every first read is late; the own ride ended, so the lists hold only the guest ride.
      await listsHeld;
      return restRowsResponse(req, [guest]);
    });
    useAuthStore.setState({ isInitialized: true });
    function App() {
      useRideInit();
      useNotificationSetup(RIDER.id);
      return <HomeScreen />;
    }
    try {
      await renderScreen(App);
      const tap = vi.mocked(Notifications.addNotificationResponseReceivedListener).mock.lastCall?.[0];
      await act(async () => {
        tap?.({ notification: { request: { content: { data: { type: 'ride', ride_id: own.id } } } } } as never);
      });
      await waitFor(() => expect(useRideStore.getState().activeRide?.id).toBe(own.id), 15_000);
      expect(useRideStore.getState().flowStep).toBe('completed');
      expect(await AsyncStorage.getItem('@tricigo/pending_review_ride_id')).toBe(own.id);
    } finally {
      release();
    }
    // The guest ride turns up: the rating is not lost on the way to following several rides.
    await waitFor(() => expect(useRideStore.getState().activeRidesById[GUEST_ID]).toBeDefined(), 15_000);
    await waitFor(() => expect(Object.keys(useRideStore.getState().pendingReviewsById)).toEqual([own.id]), 15_000);
  }, 60_000);

  it.each(['own', 'guest'])('keeps the %s ride selected after startup reads finish (review v12, B2)', async (target) => {
    const own: Ride = {
      ...ownRide(), status: 'accepted', requester_rides_along: true,
      created_at: new Date(Date.now() - 60_000).toISOString(),
    };
    const guest: Ride = { ...ownRide(), id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    const notified = target === 'own' ? own : guest;
    let releaseSingle = () => {};
    let releaseList = () => {};
    const singleHeld = new Promise<void>((resolve) => { releaseSingle = resolve; });
    const listHeld = new Promise<void>((resolve) => { releaseList = resolve; });
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', async (req) => {
      if (req.path.includes('id=eq.' + notified.id)) return restRowsResponse(req, [notified]);
      if (req.path.includes('limit=1')) {
        await singleHeld;
        return restRowsResponse(req, [guest]);
      }
      await listHeld;
      return restRowsResponse(req, [guest, own]);
    });
    useAuthStore.setState({ isInitialized: true });
    const launch = vi.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValueOnce({
      notification: { request: { content: { data: { type: 'ride', ride_id: notified.id } } } },
    } as never);
    function App() {
      useRideInit();
      useNotificationSetup(RIDER.id);
      return <HomeScreen />;
    }
    try {
      await renderScreen(App);
      await waitFor(() => expect(backend.requests.some((req) => req.path.includes('id=eq.' + notified.id))).toBe(true));
      await flush();
      await act(async () => { releaseSingle(); });
      await flush();
    } finally {
      releaseSingle();
      releaseList();
      launch.mockReset();
    }
    await waitFor(() => expect(Object.keys(useRideStore.getState().activeRidesById).sort())
      .toEqual([own.id, guest.id].sort()));
    expect(useRideStore.getState()).toMatchObject({
      guestRidesEnabled: false, trackingRideSlots: true,
      selectedRideId: notified.id, activeRide: { id: notified.id, status: notified.status },
      flowStep: target === 'own' ? 'active' : 'searching',
    });
  }, 60_000);

  // TG-10 review v3: a lost cancel answer with two rides, and the rides to rate across a restart.
  const reviewKey = '@tricigo/pending_ride_reviews/' + RIDER.id;
  const cancelCalls = () => backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'));

  async function confirmCancel() {
    // TG-114: a search is canceled from the app's own sheet, not an Alert.
    await press(getButton(tr('ride.cancel_ride', rider)));
    await press(await waitFor(() => getButton(tr('ride.cancel_search_confirm', rider))));
  }

  it('frees the controls when the cancel answer is lost after the screen moved to the other ride (review v3, B1)', async () => {
    const own = ownRide();
    const guest: Ride = { ...own, id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    let lose: (error: Error) => void = () => {};
    backend.onPath('/rest/v1/rpc/cancel_ride', () => new Promise<Response>((_, reject) => { lose = reject; }));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => {
      const rows = [own, guest];
      const byId = rows.filter((ride) => req.path.includes('id=eq.' + ride.id));
      if (byId.length) return restRowsResponse(req, byId);
      return restRowsResponse(req, (req.path.includes('limit=1') ? [own] : rows)
        .filter((ride) => ride.status !== 'canceled'));
    });
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(new RegExp(label('guest_ride'))), 15_000);
    expect(useRideStore.getState().selectedRideId).toBe(own.id);

    await confirmCancel();
    await waitFor(() => expect(cancelCalls()).toHaveLength(1), 15_000);
    expect(useRideStore.getState().isLoading).toBe(true);
    // The server canceled it; the watcher reads that and puts the guest ride on screen.
    own.status = 'canceled';
    await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(GUEST_ID), 15_000);
    // Then the answer to the cancel is lost.
    await act(async () => { lose(new TypeError('Network request failed')); });
    await waitFor(() => expect(useRideStore.getState().isLoading).toBe(false), 15_000);

    // The guest ride stays selectable and can be canceled in turn.
    expect(getButton(new RegExp(label('guest_ride'))).getAttribute('aria-disabled')).not.toBe('true');
    backend.onPath('/rest/v1/rpc/cancel_ride', () => {
      guest.status = 'canceled';
      return json({ success: true, status: 'canceled' });
    });
    await confirmCancel();
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull(), 15_000);
    expect(cancelCalls().map((req) => (req.body as { p_ride_id: string }).p_ride_id)).toEqual([own.id, GUEST_ID]);
    expect(useRideStore.getState().isLoading).toBe(false);
  }, 60_000);

  // TG-95: the reason went in the app's language ("Canceled by passenger", "Cancelado pelo
  // passageiro"), so the same tap was stored three ways. It is now the code the web sends.
  it('cancels a search with the rider_canceled code, whatever the app language (TG-95)', async () => {
    const own = ownRide();
    backend.onPath('/rest/v1/rpc/cancel_ride', () => {
      own.status = 'canceled';
      return json({ success: true, status: 'canceled' });
    });
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [own].filter((ride) => ride.status !== 'canceled')));
    useAuthStore.setState({ isInitialized: true });
    const en = (key: string) => String(i18n.t(key, { ns: 'rider', lng: 'en' }));
    await i18n.changeLanguage('en');
    try {
      await renderScreen(HomeWithWatcher);
      await waitFor(() => getButton(en('ride.cancel_ride')), 15_000);
      await press(getButton(en('ride.cancel_ride')));
      await press(await waitFor(() => getButton(en('ride.cancel_search_confirm'))));
      await waitFor(() => expect(cancelCalls()).toHaveLength(1), 15_000);
      expect(cancelCalls()[0]!.body).toMatchObject({ p_ride_id: own.id, p_reason: 'rider_canceled' });
    } finally {
      await i18n.changeLanguage('es');
    }
  }, 60_000);

  // TG-95: when the server had already closed the search, the app said it "was canceled
  // automatically because no driver was found". The server does not say why it closed.
  it('does not invent a reason when the search had already closed (TG-95)', async () => {
    const own = ownRide();
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: false, error: 'ride_already_closed', status: 'canceled' }));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [own]));
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(tr('ride.cancel_ride', rider)), 15_000);
    await confirmCancel();
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      text1: tr('ride.already_closed_title', rider), text2: tr('ride.already_closed_msg', rider),
    })), 15_000);
    expect(JSON.stringify(vi.mocked(Toast.show).mock.calls)).not.toContain('no se encontró conductor');
  }, 60_000);

  it.each([
    ['with only the own ride active', true],
    ['with no ride active', false],
  ])('brings back a saved guest rating after a restart %s (review v3, R1)', async (_case, ownActive) => {
    const own = ownRide();
    const rated: Ride = { ...own, id: GUEST_ID, requester_rides_along: false, status: 'completed', dropoff_address: 'Destino invitado' };
    await AsyncStorage.setItem(reviewKey, JSON.stringify([GUEST_ID]));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.path.includes('id=eq.' + GUEST_ID)) return restRowsResponse(req, [rated]);
      if (req.path.includes('id=eq.' + own.id)) return restRowsResponse(req, [own]);
      return restRowsResponse(req, ownActive ? [own] : []);
    });
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(new RegExp(label('rate'))), 15_000);
    expect(Object.keys(useRideStore.getState().pendingReviewsById)).toEqual([GUEST_ID]);
    if (ownActive) {
      await waitFor(() => getButton(new RegExp(label('own_ride'))), 15_000);
      expect(useRideStore.getState().activeRide?.id).toBe(own.id);
    }
  }, 60_000);

  it('saves a ride the first plural read saw complete, and brings it back after a restart (review v3, R2)', async () => {
    const own = ownRide();
    const guest: Ride = { ...own, id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => {
      // The guest ride ended: the list leaves it out, the exact read says completed.
      if (req.path.includes('id=eq.' + GUEST_ID)) return restRowsResponse(req, [{ ...guest, status: 'completed' }]);
      if (req.path.includes('id=eq.' + own.id)) return restRowsResponse(req, [own]);
      return restRowsResponse(req, [own]);
    });
    // Both rides were followed and a second booking is open: the plural watcher starts at once.
    useRideStore.setState({ activeRidesById: { [own.id]: own, [GUEST_ID]: guest }, flowStep: 'selecting' });
    useAuthStore.setState({ isInitialized: true });
    const first = await renderScreen(HomeWithWatcher);
    await waitFor(() => expect(Object.keys(useRideStore.getState().pendingReviewsById)).toEqual([GUEST_ID]), 15_000);
    expect(useRideStore.getState().selectedRideId).not.toBe(GUEST_ID);
    const read = ridesReads();
    await waitFor(() => expect(ridesReads()).toBeGreaterThan(read + 1), 15_000);
    await flush();
    expect(JSON.parse((await AsyncStorage.getItem(reviewKey)) ?? 'null')).toEqual([GUEST_ID]);

    // A restart: the store starts empty, the rating comes back.
    await first.unmount();
    await act(async () => { useRideStore.getState().resetAll(); });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(new RegExp(label('rate'))), 15_000);
    expect(Object.keys(useRideStore.getState().pendingReviewsById)).toEqual([GUEST_ID]);
  }, 60_000);

  it('a rating closed while the restart restore reads it does not come back (review v8, R1)', async () => {
    const DONE_ID = '99999999-9999-4999-8999-999999999999';
    const own = ownRide();
    const guest: Ride = { ...own, id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    const done: Ride = { ...own, id: DONE_ID, status: 'completed', updated_at: new Date().toISOString() };
    let release = () => {};
    const doneHeld = new Promise<void>((resolve) => { release = resolve; });
    let doneAsked = false;
    await AsyncStorage.setItem(reviewKey, JSON.stringify([DONE_ID]));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', async (req) => {
      if (req.path.includes('id=eq.' + DONE_ID)) {
        doneAsked = true;
        await doneHeld;
        return restRowsResponse(req, [done]);
      }
      const rows = [own, guest];
      const byId = rows.filter((ride) => req.path.includes('id=eq.' + ride.id));
      if (byId.length) return restRowsResponse(req, byId);
      return restRowsResponse(req, req.path.includes('limit=1') ? [own] : rows);
    });
    useRideStore.setState({ activeRidesById: { [own.id]: own, [GUEST_ID]: guest }, flowStep: 'selecting' });
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => expect(doneAsked).toBe(true), 15_000);
    // Rated or closed on another screen while the read is on its way.
    await act(async () => { useRideStore.getState().clearRideReview(DONE_ID); });
    release();
    const read = ridesReads();
    await waitFor(() => expect(ridesReads()).toBeGreaterThan(read + 1), 15_000);
    await flush();
    expect(useRideStore.getState().pendingReviewsById[DONE_ID]).toBeUndefined();
    expect(JSON.parse((await AsyncStorage.getItem(reviewKey)) ?? '[]')).not.toContain(DONE_ID);
  }, 60_000);

  it('a ride booked beside a guest ride, with the switch off, leaves no form to resume (review v6, R1)', async () => {
    const guest: Ride = { ...ownRide(), id: GUEST_ID, requester_rides_along: false, dropoff_address: 'Destino invitado' };
    const booked: Ride[] = [];
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: false }]));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') {
        const ride = { ...(req.body as Ride), id: SECOND_ID, created_at: new Date().toISOString() };
        booked.push(ride);
        return json(ride, { status: 201 });
      }
      const rows = [guest, ...booked];
      const byId = rows.filter((ride) => req.path.includes('id=eq.' + ride.id));
      if (byId.length) return restRowsResponse(req, byId);
      return restRowsResponse(req, req.path.includes('limit=1') ? booked : rows);
    });
    useAuthStore.setState({ isInitialized: true });
    await renderScreen(HomeWithWatcher);
    await waitFor(() => getButton(label('book_another')), 15_000);
    expect(useRideStore.getState().trackingRideSlots).toBe(true);
    expect(useRideStore.getState().guestRidesEnabled).toBe(false);
    await press(getButton(label('book_another')));
    await waitFor(() => getByText('Lugares populares'), 15_000);
    await press(getByText('Hotel Nacional'));
    await waitFor(() => getButton(request), 15_000);
    await press(getButton(request));
    await waitFor(() => expect(booked).toHaveLength(1), 15_000);
    await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(SECOND_ID), 15_000);

    // The booking was sent: no paused form is left, so nothing offers to resume it.
    expect(useRideStore.getState().bookingStep).toBeNull();
    await flush();
    expect(screenText()).not.toContain(label('resume'));
  }, 60_000);
});
