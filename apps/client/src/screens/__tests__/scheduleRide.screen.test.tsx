// ============================================================
// A ride for later, in the rider app (TG-86).
//
// From the booking sheet the rider turns on "Programar viaje", picks the day and
// the hour on Cuba's clock, reads the price of that hour and books. The ride goes
// to "Viajes", not to the search. From its detail it can be canceled.
//
// Real below the screens, over a fake HTTP backend. Only the map and the system's
// date dialog are replaced. The phone is in Madrid: its zone must not matter.
// ============================================================

import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { dismissPicker, openPicker, pickDate } from '@tricigo/screen-test/datetimepicker';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { scheduleFromField, scheduleToField } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';
import RideDetailScreen from '../../../app/ride/[id]';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer',
  level: 'bronce', is_active: true, email: null, avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

// Every hour costs 1,250 CUP, except from 3 to 4 in the morning: 2,000.
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', service_type: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '22222222-2222-4222-8222-222222222223', min_fare_cup: 2000, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };

let backend: FakeSupabase;
let flagOn: boolean;

const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));

beforeEach(async () => {
  flagOn = true;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: flagOn }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: RIDE_ID, is_scheduled: true, scheduled_notified: false, created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function openBookingSheet() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  // The price of now: whichever band the test runs in.
  return waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP/));
}

const toggle = () => document.querySelector('[role="switch"][aria-label="Programar viaje"]') as HTMLElement | null;

/** Three days from now, on Cuba's calendar: YYYY-MM-DD. */
const DAY = scheduleToField(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);
const [year, month, day] = DAY.split('-').map(Number) as [number, number, number];

async function chooseThreeInTheMorning() {
  await waitFor(() => expect(toggle()).not.toBeNull());
  await press(toggle()!);
  await press(getButton(/^Día:/));
  expect(openPicker().mode).toBe('date');
  await pickDate(new Date(year, month - 1, day, 12, 0));
  await press(getButton(/^Hora:/));
  expect(openPicker().mode).toBe('time');
  await pickDate(new Date(year, month - 1, day, 3, 30));
}

describe('rider app, "Programar viaje"', () => {
  it("books for the chosen hour of Cuba, at that hour's price, and goes to Viajes", async () => {
    await openBookingSheet();
    await chooseThreeInTheMorning();
    expect(screenText()).toContain('Hora de Cuba');
    expect(screenText()).toMatch(/3:30\sa\.\sm\./);

    const book = await waitFor(() => getButton('Programar Triciclo · 2,000 CUP'));
    await press(book);
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/(tabs)/rides'));

    expect(inserts()).toHaveLength(1);
    expect(inserts()[0]!.body).toMatchObject({
      scheduled_at: scheduleFromField(`${DAY}T03:30`)!.toISOString(),
      estimated_fare_cup: 2000,
    });
    // Nobody is being searched yet.
    expect(useRideStore.getState().flowStep).toBe('idle');
    expect(useRideStore.getState().activeRide).toBeNull();
    expect(useRideStore.getState().draft.scheduledAt).toBeNull();
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', text1: 'Viaje programado' }));
  }, 30000);

  it('an hour that is too close is said on the sheet and never sent', async () => {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    await press(getButton(/^Día:/));
    const near = scheduleToField(new Date(Date.now() + 5 * 60_000));
    const [d, h] = near.split('T') as [string, string];
    const [y, mo, da] = d.split('-').map(Number) as [number, number, number];
    const [hh, mm] = h.split(':').map(Number) as [number, number];
    await pickDate(new Date(y, mo - 1, da, hh, mm));
    expect(screenText()).toContain('Programa el viaje con al menos 30 minutos');

    await press(await waitFor(() => getButton(/^Programar Triciclo · [\d,]+ CUP/)));
    await waitFor(() => expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: 'Revisa la hora del viaje' })));
    expect(inserts()).toHaveLength(0);
  }, 30000);

  it('closing the dialog keeps the hour, and turning it off asks for a ride now', async () => {
    await openBookingSheet();
    await waitFor(() => expect(toggle()).not.toBeNull());
    await press(toggle()!);
    const before = useRideStore.getState().draft.scheduledAt;
    await press(getButton(/^Hora:/));
    await dismissPicker();
    expect(useRideStore.getState().draft.scheduledAt).toEqual(before);
    expect(() => openPicker()).toThrow();

    await press(toggle()!);
    await press(await waitFor(() => getButton(/^Solicitar viaje Triciclo · [\d,]+ CUP/)));
    await waitFor(() => expect(inserts()).toHaveLength(1));
    expect((inserts()[0]!.body as { scheduled_at?: string | null }).scheduled_at ?? null).toBeNull();
  }, 30000);
});

describe('rider app, the detail of a scheduled ride', () => {
  const ride = {
    id: RIDE_ID, customer_id: RIDER.id, driver_id: null, status: 'searching', is_scheduled: true, scheduled_notified: false,
    scheduled_at: scheduleFromField(`${DAY}T20:30`)!.toISOString(), ride_mode: 'passenger', service_type: 'triciclo_basico', payment_method: 'cash',
    pickup_address: 'El Capitolio', dropoff_address: '23 y 12, Vedado', estimated_fare_cup: 2240, discount_amount_cup: 0,
    estimated_distance_m: 3200, estimated_duration_s: 1920, created_at: new Date().toISOString(),
  };

  it("says its hour in Cuba's time and cancels it", async () => {
    let status = 'searching';
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, status }]));
    backend.onPath('/rest/v1/rpc/cancel_ride', () => {
      status = 'canceled';
      return json({ success: true, status, rating_penalized: false, is_grace: true, cancel_count_24h: 0 });
    });
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Viaje programado'));
    expect(screenText()).toMatch(/8:30\sp\.\sm\., hora de Cuba/);

    await press(getButton('Cancelar viaje'));
    const buttons = vi.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    buttons.find((b) => b.style === 'destructive')!.onPress!();
    await waitFor(() => expect(screenText()).not.toContain('Viaje programado'));
    const calls = backend.requests.filter((r) => r.path.startsWith('/rest/v1/rpc/cancel_ride'));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toMatchObject({ p_ride_id: RIDE_ID });
  }, 30000);

  it('a ride whose search already opened has no card here: it is the active ride', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, scheduled_notified: true }]));
    setSearchParams({ id: RIDE_ID });
    await renderScreen(RideDetailScreen);
    await waitFor(() => getByText('Detalle del viaje'));
    expect(screenText()).not.toContain('Viaje programado');
  }, 30000);
});

// Last: useFeatureFlag keeps the value it read for 5 minutes.
describe('rider app, with scheduled_rides_enabled off', () => {
  it('the booking sheet has no "Programar viaje"', async () => {
    flagOn = false;
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + 10 * 60_000);
    try {
      await openBookingSheet();
      await waitFor(() => expect(backend.requests.some((r) => r.path.includes('key=eq.scheduled_rides_enabled'))).toBe(true));
      await waitFor(() => expect(toggle()).toBeNull());
    } finally {
      clock.mockRestore();
    }
  }, 30000);
});
