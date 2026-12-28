// ============================================================
// A ride for later in the Expo web build of the rider app (TG-90, review v4 B3).
//
// The final price is asked again when the rider confirms. If the hour (or "Programar
// viaje" itself) changes while that price is in flight, the old hour must never be
// booked: the new one needs its own confirm.
// ============================================================

import { act } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setOnlineStatus } from '@tricigo/api';
import { scheduleToField } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0];
    return <button onClick={() => onSelect(field === 'Origen'
      ? { address: 'Capitolio', latitude: 23.1352, longitude: -82.3597 }
      : { address: 'Hotel Nacional', latitude: 23.1436, longitude: -82.3815 })}>{`elegir ${field}`}</button>;
  },
}));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
const initialOS = Platform.OS;
afterAll(() => {
  (Platform as { OS: string }).OS = initialOS;
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Rider Test', phone: '+5350000100', role: 'customer' };
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
// 3 to 4 in the morning costs 2,000.
const DAWN = { ...CONFIG, id: '22222222-2222-4222-8222-222222222223', min_fare_cup: 2000, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };
// A ride for now is priced with the clock. Every test starts at 11:00 in Havana, outside the
// dawn rule, so a ride for now costs 1,250 whatever time the suite runs (it failed on CI
// between 03:00 and 04:00 Havana). Only Date is faked, and it keeps moving with real time:
// waitFor and the screen's own timers still run.
const NOW = new Date('2026-12-16T15:00:00Z');
const DAY = scheduleToField(new Date(NOW.getTime() + 3 * 86_400_000)).slice(0, 10);

let backend: FakeSupabase;
const posted = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const field = () => document.querySelector('input[type="datetime-local"]') as HTMLInputElement;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  vi.setSystemTime(NOW);
  (Platform as { OS: string }).OS = 'web';
  setOnlineStatus(true);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ ...CONFIG, slug }] : []);
  });
  backend.onPath('/rest/v1/pricing_rules', (req) => restRowsResponse(req, [DAWN]));
  backend.onPath('/rest/v1/rides', (req) =>
    req.method === 'POST'
      ? json({ ...(req.body as object), id: '33333333-3333-4333-8333-333333333333', created_at: new Date().toISOString() }, { status: 201 })
      : emptyRestResponse(req));
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

it('the hour changed while the final price is asked: the old hour is never booked', async () => {
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  const checkbox = await waitFor(() => {
    const label = Array.from(document.querySelectorAll('label')).find((l) => l.textContent?.includes('Programar viaje'));
    expect(label).toBeTruthy();
    return label!.querySelector('input')!;
  }, 15000);
  await press(checkbox);
  await typeInto(field(), `${DAY}T03:30`);
  await waitFor(() => expect(screenText()).toContain('2,000'), 15000);
  const request = await waitFor(() => getButton(/^(?:Solicitar|Programar) Triciclo/), 15000);

  // Hold the next price request: the final quote of the confirm.
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  let hold = true;
  backend.onPath('/rest/v1/pricing_rules', async (req) => {
    if (hold) { hold = false; await held; }
    return restRowsResponse(req, [DAWN]);
  });
  await press(request);
  await waitFor(() => expect(hold).toBe(false), 15000);
  await typeInto(field(), `${DAY}T10:30`);
  await act(async () => { release(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(posted()).toHaveLength(0);

  // The new hour books from a new confirm, at its own price.
  await press(await waitFor(() => getButton(/^(?:Solicitar Triciclo · |Programar Triciclo · aprox\. )1,250 CUP/), 15000));
  await waitFor(() => expect(posted()).toHaveLength(1), 15000);
  const body = posted()[0]!.body as { scheduled_at: string; estimated_fare_cup: number };
  expect(scheduleToField(new Date(body.scheduled_at))).toBe(`${DAY}T10:30`);
  expect(body.estimated_fare_cup).toBe(1250);
}, 60000);

// TG-90 B3: a ride for now and "Programar viaje" with the field emptied both have no hour, so the
// hour alone could not tell them apart. The request belongs to the switch and the field as they were.
async function routeAndCheckbox() {
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  return waitFor(() => {
    const label = Array.from(document.querySelectorAll('label')).find((l) => l.textContent?.includes('Programar viaje'));
    expect(label).toBeTruthy();
    return label!.querySelector('input')!;
  }, 15000);
}
/** Holds the next price request; says when it was asked and releases it. */
function holdNextPrice() {
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const state = { hold: true };
  backend.onPath('/rest/v1/pricing_rules', async (req) => {
    if (state.hold) { state.hold = false; await held; }
    return restRowsResponse(req, [DAWN]);
  });
  return { release: () => release(), asked: () => !state.hold };
}

it('a ride for now, then "Programar viaje" on and the hour emptied: nothing is booked', async () => {
  const checkbox = await routeAndCheckbox();
  const request = await waitFor(() => getButton(/^(?:Solicitar Triciclo · |Programar Triciclo · aprox\. )1,250 CUP/), 15000);
  const price = holdNextPrice();
  await press(request);
  await waitFor(() => expect(price.asked()).toBe(true), 15000);
  await press(checkbox);
  await typeInto(field(), '');
  await act(async () => { price.release(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(posted()).toHaveLength(0);
}, 60000);

it('a ride for later, then the switch off: the hour is never booked as a ride for now', async () => {
  const checkbox = await routeAndCheckbox();
  await press(checkbox);
  await typeInto(field(), `${DAY}T03:30`);
  await waitFor(() => expect(screenText()).toContain('2,000'), 15000);
  const request = await waitFor(() => getButton(/^(?:Solicitar Triciclo · |Programar Triciclo · aprox\. )2,000 CUP/), 15000);
  const price = holdNextPrice();
  await press(request);
  await waitFor(() => expect(price.asked()).toBe(true), 15000);
  await press(checkbox);
  await act(async () => { price.release(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(posted()).toHaveLength(0);
}, 60000);

// TG-100 (cross-review pr1578-tg100-sync-c2, B1): a value that changed and came back is not the one confirmed.
it('"Programar viaje" switched on and off again while the price is asked: the rider confirms again', async () => {
  const checkbox = await routeAndCheckbox();
  const request = await waitFor(() => getButton(/^Solicitar Triciclo · 1,250 CUP/), 15000);
  const price = holdNextPrice();
  await press(request);
  await waitFor(() => expect(price.asked()).toBe(true), 15000);
  await press(checkbox);
  await press(checkbox);
  await act(async () => { price.release(); });
  await act(async () => { await new Promise((r) => setTimeout(r, 300)); });
  expect(posted()).toHaveLength(0);
}, 60000);
