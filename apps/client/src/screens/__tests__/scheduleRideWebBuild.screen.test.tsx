// The rider app's web build has its own booking panel (WebHomeScreen). Its "Programar
// viaje" read the hour in the browser's zone and ignored the switch (TG-90).
import type * as RN from 'react-native';
import { act } from 'react';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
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
// The address search is not what this tests: a button per field that picks a place.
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

describe("the rider app's web build, a ride for later", () => {
  it("sends the hour of Cuba at that hour's price; too close is not sent", async () => {
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/^Origen/), 5000));
    await press(getButton(/^Destino/));
    await waitFor(() => getButton(/^(?:Solicitar|Programar) .* CUP/), 5000);
    await waitFor(() => expect(checkbox()).toBeTruthy(), 5000);
    await press(checkbox()!);
    expect(screenText()).toContain('Hora de Cuba');

    await typeInto(field(), scheduleToField(new Date(Date.now() + 10 * 60_000)));
    await press(await waitFor(() => getButton(/^(?:Solicitar|Programar) .* CUP/), 5000));
    expect(screenText()).toContain('Programa el viaje con al menos 30 minutos');
    expect(inserts()).toHaveLength(0);

    await typeInto(field(), `${DAY}T03:30`);
    await press(await waitFor(() => getButton(/^(?:Solicitar|Programar) .*2,000 CUP/), 5000));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/(tabs)/rides'), 5000);
    expect(inserts()).toHaveLength(1);
    const body = inserts()[0]!.body as { scheduled_at: string; estimated_fare_cup: number };
    expect(scheduleToField(new Date(body.scheduled_at))).toBe(`${DAY}T03:30`);
    expect(body.estimated_fare_cup).toBe(2000);
    expect(useRideStore.getState().activeRide).toBeNull();
  }, 30000);

  it("the answer about a coupon that lands after the hour changed is not that hour's discount", async () => {
    // 10 % of the fare it was asked for, answered when the test says.
    const answers: Array<() => void> = [];
    backend.onPath('/rest/v1/rpc/validate_promo_code', (req) => new Promise((resolve) => {
      const fare = (req.body as { p_fare_amount: number }).p_fare_amount;
      answers.push(() => resolve(json({ valid: true, promotion_id: '55555555-5555-4555-8555-555555555555', code: 'DIEZ', type: 'percentage_discount', discount_amount: fare / 10 })));
    }));
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/^Origen/), 5000));
    await press(getButton(/^Destino/));
    await waitFor(() => expect(checkbox()).toBeTruthy(), 5000);
    await press(checkbox()!);
    await typeInto(field(), `${DAY}T03:30`);
    await waitFor(() => getButton(/^(?:Solicitar|Programar) .*2,000 CUP/), 5000);
    await typeInto(getField('Ingresa un código'), 'DIEZ');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(answers).toHaveLength(1));

    await typeInto(field(), `${DAY}T10:30`);
    await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,250 CUP/), 5000);
    await act(async () => { answers[0]!(); await new Promise((r) => setTimeout(r, 50)); });
    expect(screenText()).not.toContain('Descuento: -');
    await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,250 CUP/));

    // Asked again, it is the discount of this hour.
    await press(getButton('Aplicar'));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[1]!(); });
    await press(await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,125 CUP/), 5000));
    await waitFor(() => expect(inserts()).toHaveLength(1), 5000);
    expect(inserts()[0]!.body).toMatchObject({ estimated_fare_cup: 1250, discount_amount_cup: 125 });
  }, 30000);

  // Codex, 0cdf9ebc7, R2: the first request was saved and its answer lost; the rider takes the code off
  // and asks again. The ride in the list is the first one, with its discount, and nothing said so.
  it('says that the ride in "Viajes" is the one of the first try', async () => {
    const saved: Record<string, unknown>[] = [];
    let lost = true;
    backend.onPath('/rest/v1/rpc/validate_promo_code', () => json({
      valid: true, promotion_id: '55555555-5555-4555-8555-555555555555', code: 'DIEZ', type: 'percentage_discount', discount_amount: 125,
    }));
    backend.onPath('/rest/v1/rides', (req) => {
      if (req.method === 'POST') saved.push({ ...(req.body as object), status: 'searching', created_at: new Date().toISOString() });
      if (lost) throw new TypeError('Network request failed');
      return req.path.includes('id=eq.') ? restRowsResponse(req, saved) : emptyRestResponse(req);
    });
    await renderScreen(HomeScreen);
    await press(await waitFor(() => getButton(/^Origen/), 5000));
    await press(getButton(/^Destino/));
    await waitFor(() => expect(checkbox()).toBeTruthy(), 5000);
    await press(checkbox()!);
    await typeInto(field(), `${DAY}T10:30`);
    await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,250 CUP/), 5000);
    await typeInto(getField('Ingresa un código'), 'DIEZ');
    await press(getButton('Aplicar'));
    await press(await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,125 CUP/), 5000));
    await waitFor(() => expect(saved).toHaveLength(1), 5000);
    await press(await waitFor(() => getButton('Quitar')));
    lost = false;
    await press(await waitFor(() => getButton(/^(?:Solicitar|Programar) .*1,250 CUP/), 8000));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/(tabs)/rides'), 8000);
    expect(saved).toHaveLength(1);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({
      type: 'success', text2: expect.stringContaining('Ya estaba programado desde tu primer intento'),
    }));
  }, 30000);
});
