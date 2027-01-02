// TG-90 v6 B1: the rider app's web build (WebHomeScreen) books through createRide, which
// asks GoTrue who is booking before its INSERT. The schedule can change while that answer
// is pending: the old hour, or a ride for later turned into one for now, was sent.
import type * as RN from 'react-native';
import { act } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { scheduleToField } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';

vi.mock('react-native', async (importOriginal) => {
  const real = await importOriginal<typeof RN>();
  return { ...real, Platform: { ...real.Platform, OS: 'web' } };
});
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: object) => void }) => (
    <button
      type="button"
      aria-label={placeholder}
      onClick={() => onSelect(placeholder.startsWith('Origen')
        ? { address: 'El Capitolio', latitude: 23.1352, longitude: -82.3597 }
        : { address: 'Hotel Nacional', latitude: 23.1426, longitude: -82.381 })}
    />
  ),
}));

import HomeScreen from '../../../app/(tabs)/index';

const realTz = process.env.TZ;
process.env.TZ = 'Europe/Madrid';
afterAll(() => {
  if (realTz === undefined) delete process.env.TZ;
  else process.env.TZ = realTz;
});

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true };
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', service_type: 'triciclo_basico', is_active: true,
  base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4,
};
const DAWN = { ...CONFIG, id: '22222222-2222-4222-8222-222222222223', min_fare_cup: 2000, time_window_start: '03:00:00', time_window_end: '04:00:00', day_of_week: null };
const DAY = scheduleToField(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);

let backend: FakeSupabase;
const inserts = () => backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'));
const checkbox = () => Array.from(document.querySelectorAll('label')).find((l) => l.textContent?.includes('Programar viaje'))?.querySelector('input');
const field = () => document.querySelector('input[type="datetime-local"]') as HTMLInputElement;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/feature_flags', (req) =>
    restRowsResponse(req, req.path.includes('key=eq.scheduled_rides_enabled') ? [{ value: true }] : []));
  backend.onPath('/rest/v1/service_type_configs', (req) =>
    restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico') ? [CONFIG] : []));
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

/** Holds GoTrue's /auth/v1/user (requireCallerId in createRide) until release(). */
function holdCallerCheck() {
  let release!: () => void;
  const opened = new Promise<void>((r) => { release = r; });
  let reached = false;
  backend.onPath('/auth/v1/user', async () => {
    reached = true;
    await opened;
    return json({
      id: RIDER.id, aud: 'authenticated', role: 'authenticated', phone: RIDER.phone.replace(/^\+/, ''), email: '',
      app_metadata: { provider: 'phone' }, user_metadata: {}, created_at: new Date(0).toISOString(),
    });
  });
  return { reached: () => reached, release: () => release() };
}

async function bookingAtThreeThirty() {
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton(/^Origen/), 5000));
  await press(getButton(/^Destino/));
  await waitFor(() => expect(checkbox()).toBeTruthy(), 5000);
  await press(checkbox()!);
  await typeInto(field(), `${DAY}T03:30`);
  return waitFor(() => getButton(/^(?:Solicitar|Programar) .*2,000 CUP/), 5000);
}

describe("the rider app's web build, the schedule changes while GoTrue is asked (TG-90 v6 B1)", () => {
  it('changing the hour sends nothing and asks to confirm again', async () => {
    const book = await bookingAtThreeThirty();
    const g = holdCallerCheck();
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true), 5000);
    await typeInto(field(), `${DAY}T10:30`);
    await act(async () => { g.release(); await new Promise((r) => setTimeout(r, 300)); });
    expect(inserts()).toHaveLength(0);
    await waitFor(() => expect(screenText()).toContain('Cambiaste la hora del viaje. Revisa y confirma de nuevo.'), 5000);
  }, 30000);

  it('turning "Programar" off sends nothing and asks to confirm again', async () => {
    const book = await bookingAtThreeThirty();
    const g = holdCallerCheck();
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true), 5000);
    await press(checkbox()!);
    await act(async () => { g.release(); await new Promise((r) => setTimeout(r, 300)); });
    expect(inserts()).toHaveLength(0);
    await waitFor(() => expect(screenText()).toContain('Cambiaste la hora del viaje. Revisa y confirma de nuevo.'), 5000);
  }, 30000);

  it('control: with the schedule unchanged the held check still books', async () => {
    const book = await bookingAtThreeThirty();
    const g = holdCallerCheck();
    await press(book);
    await waitFor(() => expect(g.reached()).toBe(true), 5000);
    g.release();
    await waitFor(() => expect(inserts()).toHaveLength(1), 5000);
    expect(scheduleToField(new Date((inserts()[0]!.body as { scheduled_at: string }).scheduled_at))).toBe(`${DAY}T03:30`);
  }, 30000);
});
