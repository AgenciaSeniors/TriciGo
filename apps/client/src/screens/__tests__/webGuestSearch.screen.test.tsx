// ============================================================
// Expo Web home with two rides (TG-10 review v6, B1 and B2; review v7, B1, B2 and R1).
//
// With guest rides on, the form can hold a booking while another ride searches,
// and a booking whose answer was lost comes back as the ride the server kept.
// The search panel must show the ride its cancel button cancels, and a ride that
// came back finished must open where it is, never on the search.
//
// The real screen, store and ride service against a fake backend. The map and
// the address search are stubs: each field is one button that picks its place.
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import type { Ride } from '@tricigo/types';
import { clearRouteCache } from '@tricigo/utils';

const PLACES = {
  Origen: { address: 'Terminal 3, Aeropuerto José Martí', latitude: 22.9978, longitude: -82.4076 },
  Destino: { address: 'Calle O esq. 21, Vedado', latitude: 23.1436, longitude: -82.3815 },
};

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({
  WebMapView: ({ routeCoords }: { routeCoords: [number, number][] }) =>
    <div data-testid="web-map" data-route={JSON.stringify(routeCoords)} />,
}));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0] as keyof typeof PLACES;
    return <button type="button" onClick={() => onSelect(PLACES[field])}>{`elegir ${field}`}</button>;
  },
}));

import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Ana', role: 'customer' };
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120,
  per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const REQUEST = /^Solicitar .+ · /;
const DRIVER_PROFILE = '77777777-7777-4777-8777-777777777777';
const DRIVER_USER = '88888888-8888-4888-8888-888888888888';

function ride(id: string, status: string, dropoff: string, extra: Record<string, unknown> = {}): Ride {
  return {
    id, customer_id: RIDER.id, status, service_type: 'triciclo_basico', payment_method: 'cash',
    ride_mode: 'passenger', pickup_address: 'Parque Central, Habana Vieja', dropoff_address: dropoff,
    pickup_location: { latitude: 23.1371, longitude: -82.3586 },
    dropoff_location: { latitude: 23.1426, longitude: -82.381 },
    estimated_fare_cup: 1250, estimated_distance_m: 2500, estimated_duration_s: 600,
    created_at: new Date(Date.now() - 900_000).toISOString(), updated_at: new Date().toISOString(),
    ...extra,
  } as Ride;
}

/** The driver of a finished ride, as the rider's reads return it. */
function serveDriver() {
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([
    { user_id: DRIVER_USER, rating_avg: 4.8, total_rides_completed: 12 },
  ]));
}
const phone = Platform.OS;
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'web';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
  clearRouteCache();
  backend.onFunction('directions-google', (req) => {
    const { origin, destination } = req.body as { origin: { latitude: number; longitude: number }; destination: { latitude: number; longitude: number } };
    return json({ coordinates: [[origin.latitude, origin.longitude], [destination.latitude, destination.longitude]], distance_m: 25_000, duration_s: 1800 });
  });
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  // The Moto Deportiva has no price without its band (00856).
  backend.onPath('/rest/v1/pricing_rules', (req) => (req.path.includes('moto_deportiva') ? json([{ ...CONFIG, id: 'band' }]) : emptyRestResponse(req)));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useRideStore.setState({ guestRidesEnabled: true });
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

afterEach(() => {
  vi.useRealTimers();
  (Platform as { OS: string }).OS = phone;
  useRideStore.setState({ guestRidesEnabled: false });
});

/** Home → the trip of the form, priced. Returns the request button. */
async function priceTheForm() {
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  return waitFor(() => {
    const button = getButton(REQUEST);
    expect(isDisabled(button)).toBe(false);
    return button;
  }, 15000);
}

describe('Expo Web home with two rides (TG-10)', () => {
  // TG-102: the search panel decided the unit by the method alone, so a divided ride said TriciCoin.
  it.each([[true, 'CUP'], [false, 'TriciCoin']])('the search of a TriciCoin ride, divided: %s, says %s', async (is_split, unit) => {
    const searching = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar', {
      payment_method: 'tricicoin', is_split, estimated_fare_cup: 4568, estimated_fare_trc: 4568,
    });
    useRideStore.setState({ activeRide: searching, flowStep: 'searching' });
    await renderScreen(HomeScreen);
    await waitFor(() => expect(screenText()).toContain(`4,568 ${unit}`));
    expect(screenText()).not.toContain(`4,568 ${unit === 'CUP' ? 'TriciCoin' : 'CUP'}`);
  });

  // TG-109: the same amount as the payment on the phone, an estimate and with the discount taken off.
  it.each([true, false])('the search says what the rider will pay, as an estimate (guest rides %s)', async (guestRidesEnabled) => {
    const searching = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar', {
      estimated_fare_cup: 4568, discount_amount_cup: 568,
    });
    if (guestRidesEnabled) {
      useRideStore.setState({ activeRide: searching, flowStep: 'searching' });
      await renderScreen(HomeScreen);
    } else {
      useRideStore.setState({ guestRidesEnabled: false });
      backend.onPath('/rest/v1/rides', (req) => req.method === 'POST' ? json(searching, { status: 201 }) : restRowsResponse(req, []));
      await press(await priceTheForm());
    }
    await waitFor(() => expect(screenText()).toContain('~4,000 CUP'));
    expect(screenText()).not.toContain('4,568 CUP');
  }, 30_000);

  it('recovers the driver and submits a rating after tipping and switching rides (review v9, B1)', async () => {
    const searching = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar');
    const done = ride('66666666-6666-4666-8666-666666666666', 'completed', 'Hotel Nacional', {
      driver_id: DRIVER_PROFILE, final_fare_cup: 1250, payment_method: 'tricicoin', tip_amount: 0,
      version: 10, updated_at: '2026-12-14T10:00:00.000010Z',
    });
    let server = done;
    backend.onPath('/rest/v1/rides', (req) => req.path.includes(`id=eq.${done.id}`)
      ? restRowsResponse(req, [server]) : emptyRestResponse(req));
    backend.onPath('/rest/v1/rpc/add_tip', () => {
      server = { ...done, tip_amount: 125, version: 11, updated_at: '2026-12-14T10:00:00.000011Z' };
      return json('tip-test');
    });
    serveDriver();
    backend.onPath('/rest/v1/reviews', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), id: 'rating-test' }, { status: 201 }) : emptyRestResponse(req));
    useRideStore.setState({ activeRidesById: { [searching.id]: searching }, pendingReviewsById: { [done.id]: done } });
    useRideStore.getState().selectRide(done.id);
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/^10% ·/)));
    await press(getButton(/^Dar propina ·/));
    await waitFor(() => expect(useRideStore.getState().activeRide?.tip_amount).toBe(125));
    await act(async () => { useRideStore.getState().selectRide(searching.id); });
    await press(await waitFor(() => getButton(/Calificar el viaje/)));
    await waitFor(() => expect(useRideStore.getState().rideWithDriver?.driver_user_id).toBe(DRIVER_USER));
    expect(useRideStore.getState().activeRide?.version).toBe(11);
    expect(useRideStore.getState().pendingReviewsById[done.id]?.version).toBe(11);
    const current = useRideStore.getState().rideWithDriver!;
    await act(async () => {
      useRideStore.getState().setRideWithDriver({ ...current, ...done });
    });
    expect(useRideStore.getState().rideWithDriver).toBe(current);
    await press(document.querySelector<HTMLElement>('[role="radio"][aria-label="5 estrellas"]')!);
    await press(getButton('Enviar calificación'));
    await waitFor(() => expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/reviews'))).toHaveLength(1));
    expect(backend.requests.find((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/reviews'))?.body)
      .toMatchObject({ ride_id: done.id, reviewee_id: DRIVER_USER, rating: 5 });
  }, 30000);

  it.each([true, false])('preserves the guest in the Moto fallback, with cached contact %s (review v9, B2)', async (cached) => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    backend.onPath('/rest/v1/rpc/get_moto_deportiva_status', () => json({ status: 'available', waiting: false }));
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), customer_id: RIDER.id, status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    await priceTheForm();
    const label = (key: string) => tr('guest_ride.' + key, { ns: 'rider' });
    if (cached) {
      await press(getButton(/^Moto Deportiva/));
      await press(getButton(label('guest')));
      await typeInto(getField(label('name')), 'Mara Prueba');
      await typeInto(getField(label('phone')), '5 000 0100');
      await press(getButton(REQUEST));
      await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    } else {
      const guest = ride('44444444-4444-4444-8444-444444444444', 'searching', 'Playa Santa María del Mar', {
        service_type: 'moto_deportiva', requester_rides_along: false,
      });
      await act(async () => { useRideStore.getState().setActiveRide(guest); useRideStore.getState().setFlowStep('searching'); });
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    await press(getButton('Cambiar a Moto'));
    const request = await waitFor(() => { const b = getButton(REQUEST); expect(isDisabled(b)).toBe(false); return b; });
    if (!cached) {
      await press(request);
      expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
      await typeInto(getField(label('name')), 'Mara Prueba');
      await typeInto(getField(label('phone')), '5 000 0100');
    }
    await press(getButton(REQUEST));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(inserts.at(-1)?.body).toMatchObject({ service_type: 'moto_standard', requester_rides_along: false, passenger_phone: '+5350000100' });
  }, 30000);

  it('quotes and books the restored Moto Deportiva stop when switching to Moto (review v12, B1)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const selected = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Destino propio', {
      service_type: 'moto_deportiva', requester_rides_along: true,
    });
    const other = ride('44444444-4444-4444-8444-444444444444', 'searching', 'Destino invitado', {
      requester_rides_along: false,
    });
    const stop = { address: 'Parada Prado', latitude: 23.1395, longitude: -82.3601, sort_order: 1 };
    const surcharge = 164;
    backend.onPath('/rest/v1/service_type_configs', (req) => {
      const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
      return restRowsResponse(req, slug ? [{ ...CONFIG, slug, per_km_rate_cup: 0, per_minute_rate_cup: 0 }] : []);
    });
    backend.onPath('/rest/v1/pricing_rules', () => json([{ ...CONFIG, id: 'band', per_km_rate_cup: 0, per_minute_rate_cup: 0 }]));
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', (req) => {
      expect(req.body).toEqual({ p_ride_id: selected.id });
      return json([{ ...stop, id: 'stop-test', ride_id: selected.id }]);
    });
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(surcharge));
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
    backend.onPath('/rest/v1/rpc/create_ride_with_stops', (req) => {
      const { p_ride } = req.body as { p_ride: object };
      return json(ride('66666666-6666-4666-8666-666666666666', 'searching', selected.dropoff_address, {
        ...p_ride, estimated_fare_cup: CONFIG.min_fare_cup + surcharge,
      }));
    });
    useRideStore.setState({ activeRidesById: { [selected.id]: selected, [other.id]: other } });
    useRideStore.getState().selectRide(selected.id);

    await renderScreen(HomeScreen);
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    await press(await waitFor(() => getButton('Cambiar a Moto')));
    const request = await waitFor(() => {
      const button = getButton(REQUEST);
      expect(button.textContent).toContain('1,414 CUP');
      expect(isDisabled(button)).toBe(false);
      return button;
    });
    expect(screenText()).toContain(stop.address);
    const previews = () => backend.requests.filter((req) => req.path.startsWith('/rest/v1/rpc/preview_stops_surcharge')
      && (req.body as { p_service_type: string }).p_service_type === 'moto_standard');
    expect(previews()).toHaveLength(1);
    await press(request);
    const created = await waitFor(() => {
      const result = backend.requests.find((req) => req.path.startsWith('/rest/v1/rpc/create_ride_with_stops'));
      expect(result).toBeDefined();
      return result!;
    });
    expect(previews()).toHaveLength(2);
    for (const preview of previews()) {
      expect(preview.body).toMatchObject({ p_stops: [{ lat: stop.latitude, lng: stop.longitude }] });
    }
    expect(created.body).toMatchObject({
      p_ride: { service_type: 'moto_standard', estimated_fare_cup: CONFIG.min_fare_cup },
      p_waypoints: [{ address: stop.address, sort_order: stop.sort_order, location: 'POINT(-82.3601 23.1395)' }],
    });
    const waypointsRead = backend.requests.findIndex((req) => req.path.startsWith('/rest/v1/rpc/get_ride_waypoints_with_coords'));
    const canceled = backend.requests.findIndex((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'));
    expect(waypointsRead).toBeGreaterThanOrEqual(0);
    expect(canceled).toBeGreaterThan(waypointsRead);
    expect(useRideStore.getState().activeRidesById[other.id]).toBeDefined();
  }, 30000);

  it('keeps the Moto Deportiva searching if reading its stops fails (review v12, B1)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const selected = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Destino propio', {
      service_type: 'moto_deportiva',
    });
    backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json({ code: 'XX000', message: 'boom' }, { status: 500 }));
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
    useRideStore.getState().setActiveRide(selected);
    useRideStore.getState().setFlowStep('searching');
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      await renderScreen(HomeScreen);
      await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
      await press(await waitFor(() => getButton('Cambiar a Moto')));
      await waitFor(() => expect(alert).toHaveBeenCalledWith(tr('home.web_cancel_failed', { ns: 'rider' })));
      expect(backend.requests.some((req) => req.path.startsWith('/rest/v1/rpc/cancel_ride'))).toBe(false);
      expect(useRideStore.getState()).toMatchObject({ activeRide: { id: selected.id }, flowStep: 'searching' });
    } finally {
      alert.mockRestore();
    }
  }, 30000);

  it('replaces the selected trip and preserves the paused form (review v9, B3)', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ success: true }));
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), customer_id: RIDER.id, status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    await priceTheForm();
    const draft = useRideStore.getState().draft;
    await typeInto(getField(tr('home.web_promo_placeholder', { ns: 'rider' })), 'PAUSED');
    await press(getButton(tr('guest_ride.guest', { ns: 'rider' })));
    await typeInto(getField(tr('guest_ride.name', { ns: 'rider' })), 'Mara Prueba');
    await typeInto(getField(tr('guest_ride.phone', { ns: 'rider' })), '5 000 0100');
    const selected = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar', {
      service_type: 'moto_deportiva', dropoff_location: { latitude: 23.1796, longitude: -82.2105 },
    });
    await act(async () => { useRideStore.getState().setActiveRide(selected); useRideStore.getState().setFlowStep('searching'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); });
    await press(getButton('Cambiar a Moto'));
    await waitFor(() => expect(document.querySelector('[data-testid="web-map"]')?.getAttribute('data-route'))
      .toBe('[[23.1371,-82.3586],[23.1796,-82.2105]]'));
    await press(await waitFor(() => { const b = getButton(REQUEST); expect(isDisabled(b)).toBe(false); return b; }));
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'));
    const inserted = backend.requests.find((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))?.body;
    expect(inserted).toMatchObject({
      service_type: 'moto_standard', pickup_address: 'Parque Central, Habana Vieja', dropoff_address: 'Playa Santa María del Mar',
      pickup_location: 'POINT(-82.3586 23.1371)', dropoff_location: 'POINT(-82.2105 23.1796)',
    });
    expect(useRideStore.getState().draft).toBe(draft);
    expect(useRideStore.getState().bookingStep).toBe('selecting');
    await act(async () => { useRideStore.getState().resumeBooking(); });
    expect(screenText()).toContain('Terminal 3, Aeropuerto José Martí');
    expect(screenText()).toContain('Calle O esq. 21, Vedado');
    expect(getButton(REQUEST).textContent).toContain('Triciclo');
    expect((getField(tr('home.web_promo_placeholder', { ns: 'rider' })) as HTMLInputElement).value).toBe('PAUSED');
    await waitFor(() => expect(document.querySelector('[data-testid="web-map"]')?.getAttribute('data-route'))
      .toBe('[[22.9978,-82.4076],[23.1436,-82.3815]]'));
    await press(await waitFor(() => { const b = getButton(REQUEST); expect(isDisabled(b)).toBe(false); return b; }));
    const inserts = backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
    expect(inserts).toHaveLength(2);
    expect(inserts[1]?.body).toMatchObject({
      service_type: 'triciclo_basico', pickup_address: 'Terminal 3, Aeropuerto José Martí', dropoff_address: 'Calle O esq. 21, Vedado',
      pickup_location: 'POINT(-82.4076 22.9978)', dropoff_location: 'POINT(-82.3815 23.1436)',
      requester_rides_along: false, passenger_phone: '+5350000100',
    });
  }, 30000);

  it('the search panel shows the ride on screen, not the booking paused in the form (review v6, B1)', async () => {
    await priceTheForm();
    const other = {
      id: '55555555-5555-4555-8555-555555555555', customer_id: RIDER.id, status: 'searching',
      service_type: 'moto_standard', payment_method: 'cash', ride_mode: 'passenger',
      pickup_address: 'Parque Central, Habana Vieja', dropoff_address: 'Playa Santa María del Mar',
      pickup_location: { latitude: 23.1371, longitude: -82.3586 },
      dropoff_location: { latitude: 23.1796, longitude: -82.2105 },
      estimated_fare_cup: 3170, estimated_distance_m: 21500, estimated_duration_s: 1800,
      created_at: new Date().toISOString(),
    } as Ride;
    await act(async () => {
      useRideStore.getState().setActiveRide(other);
      useRideStore.getState().setFlowStep('searching');
    });

    await waitFor(() => expect(screenText()).toContain('Playa Santa María del Mar'));
    expect(screenText()).toContain('Parque Central, Habana Vieja');
    expect(screenText()).toContain(`${(3170).toLocaleString('es-CU')} CUP`);
    expect(screenText()).toContain('21.5 km');
    expect(screenText()).toContain('~30 min');
    // The form's trip stays paused: nothing of it is on the panel.
    expect(screenText()).not.toContain('Terminal 3, Aeropuerto José Martí');
    expect(screenText()).not.toContain('Calle O esq. 21, Vedado');
  }, 30000);

  it.each(['completed', 'canceled'] as const)(
    'a lost answer that brings back a %s ride never opens the search (review v6, B2)',
    async (status) => {
      let saved: Record<string, unknown> | null = null;
      backend.onPath('/rest/v1/rides', (req) => {
        if (req.method === 'POST') {
          const body = req.body as Record<string, unknown>;
          // The server commits the ride and the answer is lost; when the app reads it back, it has ended.
          saved = {
            ...body, customer_id: RIDER.id, status, ride_mode: 'passenger',
            pickup_lat: PLACES.Origen.latitude, pickup_lng: PLACES.Origen.longitude,
            dropoff_lat: PLACES.Destino.latitude, dropoff_lng: PLACES.Destino.longitude,
            created_at: new Date(Date.now() - 600_000).toISOString(), updated_at: new Date().toISOString(),
            ...(status === 'completed' ? { final_fare_cup: body.estimated_fare_cup, completed_at: new Date().toISOString() } : {}),
          };
          throw new TypeError('Network request failed');
        }
        if (saved && req.path.includes(`id=eq.${saved.id as string}`)) return restRowsResponse(req, [saved]);
        return emptyRestResponse(req);
      });

      // The service reads the ride it booked after the lost answer, and hands it back.
      await press(await priceTheForm());
      await waitFor(() => expect(saved).not.toBeNull(), 15000);

      const id = (saved as Record<string, unknown> | null)?.id as string;
      if (status === 'completed') {
        await waitFor(() => expect(useRideStore.getState().pendingReviewsById[id]).toBeDefined(), 15000);
        expect(useRideStore.getState().flowStep).toBe('completed');
      } else {
        await waitFor(() => expect(useRideStore.getState().activeRide).toBeNull(), 15000);
        expect(useRideStore.getState().flowStep).toBe('idle');
      }
      expect(useRideStore.getState().activeRidesById[id]).toBeUndefined();
      expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(1);
    },
    30000,
  );

  it('a ride booked beside a guest ride, with the switch off, leaves no form to resume (review v6, R1)', async () => {
    const guest = {
      id: '44444444-4444-4444-8444-444444444444', customer_id: RIDER.id, status: 'searching',
      service_type: 'triciclo_basico', payment_method: 'cash', ride_mode: 'passenger', requester_rides_along: false,
      pickup_address: 'Parque Central, Habana Vieja', dropoff_address: 'Destino invitado',
      pickup_location: { latitude: 23.1371, longitude: -82.3586 },
      dropoff_location: { latitude: 23.1426, longitude: -82.381 },
      estimated_fare_cup: 1250, estimated_distance_m: 2500, estimated_duration_s: 600,
      created_at: new Date().toISOString(),
    } as Ride;
    backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
      ? json({ ...(req.body as object), customer_id: RIDER.id, status: 'searching', created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
    // The switch is off; a guest ride is followed, and the rider opened a booking beside it.
    useRideStore.setState({ guestRidesEnabled: false, trackingRideSlots: true, activeRidesById: { [guest.id]: guest } });
    useRideStore.getState().setFlowStep('selecting');
    expect(useRideStore.getState().bookingStep).toBe('selecting');

    await press(await priceTheForm());
    await waitFor(() => expect(useRideStore.getState().flowStep).toBe('searching'), 15000);
    expect(useRideStore.getState().bookingStep).toBeNull();
  }, 30000);

  it('a finished ride chosen among the rides opens its rating, sends it for that ride and keeps the other (review v7, B1)', async () => {
    const searching = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar');
    const done = ride('66666666-6666-4666-8666-666666666666', 'completed', 'Hotel Nacional', {
      driver_id: DRIVER_PROFILE, final_fare_cup: 1250, completed_at: new Date().toISOString(),
    });
    backend.onPath('/rest/v1/rides', (req) => req.path.includes(`id=eq.${done.id}`)
      ? restRowsResponse(req, [{ ...done, pickup_lat: 23.1371, pickup_lng: -82.3586, dropoff_lat: 23.1426, dropoff_lng: -82.381 }])
      : emptyRestResponse(req));
    serveDriver();
    const reviews: Record<string, unknown>[] = [];
    backend.onPath('/rest/v1/reviews', (req) => {
      if (req.method !== 'POST') return emptyRestResponse(req);
      reviews.push(req.body as Record<string, unknown>);
      return json({ ...(req.body as object), id: '99999999-9999-4999-8999-999999999999' }, { status: 201 });
    });
    useRideStore.setState({ activeRidesById: { [searching.id]: searching }, pendingReviewsById: { [done.id]: done } });
    useRideStore.getState().setActiveRide(searching);
    useRideStore.getState().setFlowStep('searching');

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/Calificar el viaje/)));

    // The rating of the finished ride is on screen, not the trip in progress.
    const fiveStars = await waitFor(() => {
      const star = document.querySelector<HTMLElement>('[role="radio"][aria-label="5 estrellas"]');
      expect(star).not.toBeNull();
      return star!;
    }, 15000);
    expect(screenText()).not.toContain('Tu conductor está en camino');
    await press(fiveStars);
    await press(await waitFor(() => getButton('Enviar calificación')));

    await waitFor(() => expect(reviews).toHaveLength(1), 15000);
    expect(reviews[0]).toMatchObject({ ride_id: done.id, reviewee_id: DRIVER_USER, rating: 5 });
    await waitFor(() => expect(useRideStore.getState().pendingReviewsById[done.id]).toBeUndefined(), 15000);
    // The other ride goes on searching.
    expect(useRideStore.getState().activeRidesById[searching.id]).toBeDefined();
  }, 30000);

  it('a cancel answered "already closed" for a ride that completed sends it to the ratings and keeps the other (review v7, B2)', async () => {
    const shown = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar');
    const other = ride('44444444-4444-4444-8444-444444444444', 'searching', 'Destino invitado', { requester_rides_along: false });
    // The server finished the ride on screen while this tab still showed it searching.
    const finished = { ...shown, status: 'completed', driver_id: DRIVER_PROFILE, final_fare_cup: 1250,
      completed_at: new Date().toISOString(), updated_at: new Date(Date.now() + 60_000).toISOString(), pickup_lat: 23.1371, pickup_lng: -82.3586, dropoff_lat: 23.1426, dropoff_lng: -82.381 };
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ error: 'ride_already_closed', status: 'completed' }));
    backend.onPath('/rest/v1/rides', (req) => req.path.includes(`id=eq.${shown.id}`)
      ? restRowsResponse(req, [finished]) : emptyRestResponse(req));
    serveDriver();
    useRideStore.setState({ activeRidesById: { [shown.id]: shown, [other.id]: other } });
    useRideStore.getState().setActiveRide(shown);
    useRideStore.getState().setFlowStep('searching');

    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/Cancelar búsqueda/), 15000));

    await waitFor(() => expect(useRideStore.getState().pendingReviewsById[shown.id]).toBeDefined(), 15000);
    expect(useRideStore.getState().pendingReviewsById[shown.id]?.status).toBe('completed');
    expect(useRideStore.getState().activeRidesById[shown.id]).toBeUndefined();
    expect(useRideStore.getState().flowStep).toBe('completed');
    expect(useRideStore.getState().activeRidesById[other.id]).toBeDefined();
    expect(backend.requests.some((r) => r.path.includes(`id=eq.${shown.id}`))).toBe(true);
  }, 30000);

  it('a failed read after "already closed" keeps the ride on screen and says the cancel failed (review v7, B2; v13, R1)', async () => {
    const shown = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar');
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ error: 'ride_already_closed', status: 'completed' }));
    backend.onPath('/rest/v1/rides', () => { throw new TypeError('Network request failed'); });
    useRideStore.setState({ activeRidesById: { [shown.id]: shown } });
    useRideStore.getState().setActiveRide(shown);
    useRideStore.getState().setFlowStep('searching');
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      await renderScreen(HomeScreen);
      await press(await waitFor(() => getButton(/Cancelar búsqueda/), 15000));

      await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/rides'))).toBe(true), 15000);
      await waitFor(() => expect(alert).toHaveBeenCalledWith(tr('home.web_cancel_failed', { ns: 'rider' })));
      // Nothing is known about how it closed: the ride stays where it was, searching on screen.
      expect(screenText()).toContain('Playa Santa María del Mar');
      expect(useRideStore.getState().flowStep).toBe('searching');
      expect(useRideStore.getState().activeRidesById[shown.id]).toBeDefined();
      expect(useRideStore.getState().pendingReviewsById[shown.id]).toBeUndefined();
    } finally {
      alert.mockRestore();
    }
  }, 30000);

  it('a cancel the server refuses keeps the ride searching and says so on the panel (review v13, R1)', async () => {
    const shown = ride('55555555-5555-4555-8555-555555555555', 'searching', 'Playa Santa María del Mar');
    backend.onPath('/rest/v1/rpc/cancel_ride', () => json({ code: 'XX000', message: 'boom' }, { status: 500 }));
    useRideStore.setState({ activeRidesById: { [shown.id]: shown } });
    useRideStore.getState().setActiveRide(shown);
    useRideStore.getState().setFlowStep('searching');
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    try {
      await renderScreen(HomeScreen);
      await press(await waitFor(() => getButton(/Cancelar búsqueda/), 15000));

      await waitFor(() => expect(alert).toHaveBeenCalledWith(tr('home.web_cancel_failed', { ns: 'rider' })), 15000);
      expect(screenText()).toContain('Playa Santa María del Mar');
      expect(useRideStore.getState().flowStep).toBe('searching');
      expect(useRideStore.getState().activeRidesById[shown.id]).toBeDefined();
    } finally {
      alert.mockRestore();
    }
  }, 30000);

  it('a rating closed without sending it does not come back on the next start, and another saved one stays (review v7, R1)', async () => {
    const done = ride('66666666-6666-4666-8666-666666666666', 'completed', 'Hotel Nacional');
    const kept = ride('33333333-3333-4333-8333-333333333333', 'completed', 'Malecón');
    useRideStore.getState().queueRideReview(done);
    await AsyncStorage.setItem('@tricigo/pending_review_ride_id', done.id);
    await act(async () => { useRideStore.getState().dismissRide(done.id); });
    await flush();
    expect(await AsyncStorage.getItem('@tricigo/pending_review_ride_id')).toBeNull();

    useRideStore.getState().queueRideReview(done);
    await AsyncStorage.setItem('@tricigo/pending_review_ride_id', kept.id);
    await act(async () => { useRideStore.getState().dismissRide(done.id); });
    await flush();
    expect(await AsyncStorage.getItem('@tricigo/pending_review_ride_id')).toBe(kept.id);
  });
});
