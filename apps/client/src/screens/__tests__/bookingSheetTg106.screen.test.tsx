// ============================================================
// TG-106, cross-review round 1 (tg106-fare-retry): the booking sheet.
//
// - TG106-01: a promo code being validated never holds "Reintentar".
// - TG106-02: the share-ride savings is what the rider pays less, capped like
//   the fare (a coupon that already covers most of it leaves less to save).
// - TG106-03: the stop surcharge line, singular and plural, and none without stops.
// - TG106-04: a delivery with no vehicle shows no fare summary.
//
// Same setup as bookRide.screen.test.tsx: the real screen against a fake backend.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react';
import { getButton, getByText, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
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

// The trip below prices at the minimum fare: 1,250 CUP.
const CONFIG = {
  id: '22222222-2222-4222-8222-222222222222',
  name_es: 'Triciclo',
  is_active: true,
  base_fare_cup: 300,
  per_km_rate_cup: 120,
  per_minute_rate_cup: 10,
  min_fare_cup: 1250,
  max_passengers: 4,
};

let backend: FakeSupabase;
/** The slugs the server has a fare config for. */
let priced: string[];

beforeEach(async () => {
  priced = ['triciclo_basico'];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () =>
    json([{ main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' }]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug && priced.includes(slug) ? [{ ...CONFIG, slug }] : []);
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function chooseHotelNacional() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
}

const card = (name: string) => getByText(name).closest('[role="button"]') as HTMLElement;

describe('TG106-01: a promo code being validated', () => {
  it('does not hold "Reintentar" for a vehicle with no price', async () => {
    let releasePromo!: () => void;
    backend.onPath('/rest/v1/rpc/validate_promo_code', async () => {
      await new Promise<void>((resolve) => { releasePromo = resolve; });
      return json({ valid: false, error: 'invalid' });
    });
    await chooseHotelNacional();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));

    await press(getByText('Código promocional'));
    await typeInto(getField('Ingresa un código'), 'PRUEBA');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('validate_promo_code'))).toBe(true));

    // Moto has no fare config: no price.
    await press(card('Moto'));
    const retry = await waitFor(() => getButton('Reintentar'));
    expect(isDisabled(retry)).toBe(false);

    const before = backend.requests.filter((r) => r.path.startsWith('/rest/v1/service_type_configs')).length;
    await press(retry);
    await waitFor(() =>
      expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/service_type_configs')).length).toBeGreaterThan(before));
    await act(async () => { releasePromo(); });
  }, 30000);
});

describe('TG106-02: what sharing the ride saves', () => {
  const shareText = () => /Pagas [\d,]+ CUP menos\./.exec(screenText())?.[0];

  it('is the fare off minus the fare on, capped like the fare', async () => {
    await chooseHotelNacional();
    expect(shareText()).toBe('Pagas 262 CUP menos.'); // floor(1250 × 3 seats × 7 %)

    // A coupon of 1,100 CUP leaves 150 CUP to pay: sharing saves those 150.
    await act(async () => { useRideStore.getState().setPromoResult({ valid: true, discountAmount: 1100 } as never); });
    await waitFor(() => expect(shareText()).toBe('Pagas 150 CUP menos.'));
  }, 30000);

  it('promises nothing when the fare is already fully discounted', async () => {
    await chooseHotelNacional();
    await act(async () => { useRideStore.getState().setPromoResult({ valid: true, discountAmount: 1250 } as never); });
    await waitFor(() => expect(shareText()).toBeUndefined());
    expect(screenText()).toContain('El conductor puede recoger a otras personas en los asientos libres.');
  }, 30000);
});

describe('TG106-03: the stop surcharge line', () => {
  it('is not there without stops, and reads singular and plural with them', async () => {
    let surcharge = 164;
    backend.onPath('/rest/v1/rpc/preview_stops_surcharge', () => json(surcharge));
    await chooseHotelNacional();
    expect(screenText()).not.toMatch(/por (la parada|las paradas)/);

    await act(async () => {
      const s = useRideStore.getState();
      s.addWaypoint();
      s.updateWaypoint(0, 'Plaza de la Revolución', { latitude: 23.1225, longitude: -82.3866 });
    });
    await waitFor(() => expect(screenText()).toContain('+164 CUP por la parada'));

    surcharge = 300;
    await act(async () => {
      const s = useRideStore.getState();
      s.addWaypoint();
      s.updateWaypoint(1, 'Coppelia', { latitude: 23.1395, longitude: -82.3825 });
    });
    await waitFor(() => expect(screenText()).toContain('+300 CUP por las paradas'));
  }, 30000);
});

describe('TG106-04: a delivery with no vehicle', () => {
  it('shows no fare summary until a vehicle is chosen', async () => {
    priced = ['triciclo_basico', 'moto_standard', 'auto_standard', 'auto_confort', 'mensajeria'];
    // A motorcycle that carries up to 20 kg (as in bookRide.screen.test.tsx).
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json([{
      vehicle_type: 'moto', max_weight_kg: 20, max_length_cm: 60, max_width_cm: 40, max_height_cm: 40,
      accepted_categories: ['documentos', 'paquete_pequeno', 'alimentos'], available_count: 1,
    }]));
    await chooseHotelNacional();
    await press(card('Mensajería'));
    await waitFor(() => expect(screenText()).toContain('Tarifa estimada'));

    // 50 kg: the motorcycle no longer fits, so the app clears the vehicle.
    await typeInto(getField('Peso estimado (kg)'), '50');
    await waitFor(() => getButton('Elige el vehículo del envío'));
    expect(useRideStore.getState().draft.delivery.deliveryVehicleType).toBeNull();
    // The flat mensajería price is still there, and no summary shows it.
    expect(useRideStore.getState().allFareEstimates?.mensajeria).toBeTruthy();
    expect(screenText()).not.toContain('Tarifa estimada');

    // 1 kg and the motorcycle chosen again: the summary is back with its price.
    await typeInto(getField('Peso estimado (kg)'), '1');
    await press(getButton('Moto'));
    await waitFor(() => expect(screenText()).toContain('Tarifa estimada'));
    expect(useRideStore.getState().draft.delivery.deliveryVehicleType).toBe('moto');
  }, 30000);
});
