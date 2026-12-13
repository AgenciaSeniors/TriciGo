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
import { Alert, findNodeHandle, UIManager } from 'react-native';
import Toast from 'react-native-toast-message';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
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
import type { Ride } from '@tricigo/types';
import { i18n } from '@tricigo/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useRideInit } from '@/hooks/useRide';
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

describe('rider books a ride from the home screen', () => {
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
      dropoff_address: 'Calle O esq. 21, Vedado',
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
    expect(screenText()).not.toContain('Se aplicó tarifa mínima');
    const zoneCalls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/get_zone_fare_minimums'));
    expect(zoneCalls.length).toBeGreaterThanOrEqual(1);
    expect(zoneCalls[0]!.body).toMatchObject({ p_pickup_lat: 22.9972, p_pickup_lng: -82.407 });

    await press(getButton('Solicitar viaje Triciclo · 24,500 CUP'));
    await waitFor(() => getByText('Buscando conductor cercano…'));
    expect(rideInserts()).toHaveLength(1);
    expect(rideInserts()[0]!.body).toMatchObject({ service_type: 'triciclo_basico', estimated_fare_cup: 24500 });
  }, 30000);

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
    const request = await fillDelivery();
    await press(request);
    await waitFor(() => getByText('Buscando conductor cercano…'));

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
    await waitFor(() => getByText('Buscando conductor cercano…'));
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
    expect(screenText()).not.toContain('Buscando conductor cercano…');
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
    await press(getButton(tr('ride.cancel_ride', rider)));
    const buttons = vi.mocked(Alert.alert).mock.lastCall?.[2];
    await act(async () => { buttons?.find((button) => button.style === 'destructive')?.onPress?.(); });
    await waitFor(() => expect(useRideStore.getState().selectedRideId).toBe(own.id));
    expect(backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))?.body)
      .toMatchObject({ p_ride_id: guestId });
    expect(screenText()).not.toContain(label('guest_ride'));
    await press(getButton(tr('ride.cancel_ride', rider)));
    const ownButtons = vi.mocked(Alert.alert).mock.lastCall?.[2];
    await act(async () => { ownButtons?.find((button) => button.style === 'destructive')?.onPress?.(); });
    await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull());
    expect(backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))
      .map((req) => (req.body as { p_ride_id: string }).p_ride_id)).toEqual([guestId, own.id]);
  });
});
