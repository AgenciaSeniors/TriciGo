// ============================================================
// Booking without a location, and how the prices arrive: TG-79.
//
// A rider with location off picks a destination. The screen used to stay with
// an empty "Punto de recogida", no vehicles, no button and no word about what
// was missing. Now it asks for the pickup and opens the search or the map.
//
// The other vehicles' prices used to be asked for only after the selected one
// arrived, and their cards were blank meanwhile.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ExpoLocation from 'expo-location';
import { act } from 'react';
import { getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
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
import { painted, textElement } from './renderedContrast';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null, default: () => null }));
// The pin picker is a map: only which end it was opened for matters here.
vi.mock('@/components/ConfirmLocationScreen', () => ({
  ConfirmLocationScreen: ({ mode }: { mode: string }) => `picker:${mode}`,
}));

// The stub's own control (packages/screen-test/src/stubs); the real module's types do not have it.
const { setLocationPermission } = ExpoLocation as unknown as {
  setLocationPermission: (status: 'granted' | 'denied') => void;
};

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

// Flat prices: the fare is the minimum, so each vehicle has its own number.
const MIN_FARE: Record<string, number> = {
  triciclo_basico: 1250,
  moto_standard: 580,
  auto_standard: 1450,
  auto_confort: 1885,
  mensajeria: 700,
};

// What the server's place search answers (search_pois_smart).
const PLACES = [
  { id: 1, name: 'Hotel Nacional', address: 'Calle O esq. 21, Vedado', latitude: 23.1375, longitude: -82.3964 },
  { id: 2, name: 'Capitolio', address: 'Paseo del Prado, Centro Habana', latitude: 23.1352, longitude: -82.3599 },
];

let backend: FakeSupabase;
/** Vehicles whose pricing config the server fails to read. */
let failing: Set<string>;
/** Vehicles whose pricing config the server has not answered yet. */
let held: Map<string, Promise<void>>;

function hold(slug: string): () => Promise<void> {
  let release!: () => void;
  held.set(slug, new Promise<void>((resolve) => { release = resolve; }));
  return async () => {
    held.delete(slug);
    await act(async () => { release(); });
  };
}

function loadingCards(): number {
  return document.querySelectorAll('[role="progressbar"][aria-label="Calculando..."]').length;
}

beforeEach(async () => {
  held = new Map();
  failing = new Set();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/search_pois_smart', (req) =>
    json(PLACES.filter((p) => JSON.stringify(req.body).includes(p.name))
      .map((p) => ({ ...p, display_name: p.name, category: 'landmark', tricigo_category: 'landmark', distance_m: null }))));
  backend.onPath('/rest/v1/service_type_configs', async (req) => {
    const slug = /slug=eq\.(\w+)/.exec(req.path)?.[1] ?? '';
    await held.get(slug);
    if (failing.has(slug)) return json({ code: 'XX000', message: 'boom' }, { status: 400 });
    const min = MIN_FARE[slug];
    return restRowsResponse(req, min
      ? [{ id: slug, slug, is_active: true, base_fare_cup: 1, per_km_rate_cup: 1, per_minute_rate_cup: 1, min_fare_cup: min }]
      : []);
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

async function pickPlace(field: string, place: string) {
  await waitFor(() => getField(field));
  await typeInto(getField(field), place);
  await press(await waitFor(() => getByText(place)));
}

async function openDestinationSearch() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
}

/** With a location, the search offers it under "Lugares populares". */
async function chooseHotelNacional() {
  await openDestinationSearch();
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
}

describe('booking with no location', () => {
  beforeEach(() => setLocationPermission('denied'));

  it('asks for the pickup, opens its search and then shows the prices', async () => {
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');

    await waitFor(() => getButton('Buscar la recogida'));
    expect(useRideStore.getState().draft.pickup).toBeNull();
    // Both the field and the sheet say what is missing.
    expect(screenText().split('Elige dónde te recogemos')).toHaveLength(3);
    expect(screenText()).toContain('Con el punto de recogida te mostramos los vehículos y sus precios.');

    await press(getButton('Buscar la recogida'));
    await waitFor(() => getByText('Usar mi ubicación'));
    expect(screenText()).toContain('Punto de recogida');

    await pickPlace('Punto de recogida', 'Capitolio');
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    expect(useRideStore.getState().draft.pickup?.address).toBeTruthy();
    expect(screenText()).not.toContain('Elige dónde te recogemos');
  }, 30000);

  it('opens the map to choose the pickup', async () => {
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');
    await waitFor(() => getButton('Elegir en el mapa'));
    await press(getButton('Elegir en el mapa'));
    await waitFor(() => expect(screenText()).toContain('picker:pickup'));
  }, 30000);

  it('a delivery asks where to pick up the package', async () => {
    await openDestinationSearch();
    await pickPlace('¿A dónde vas?', 'Hotel Nacional');
    await waitFor(() => getButton('Buscar la recogida'));
    await act(async () => { useRideStore.getState().setServiceType('mensajeria'); });
    expect(screenText().split('Elige dónde recogemos el paquete')).toHaveLength(3);
    expect(screenText()).not.toContain('Elige dónde te recogemos');
  }, 30000);
});

describe('empty address rows, back from the search (TG-100)', () => {
  beforeEach(() => setLocationPermission('denied'));

  it('draws "Punto de recogida" and "¿A dónde vas?" at 4.5:1 or more on the white card', async () => {
    await openDestinationSearch();
    await waitFor(() => getField('¿A dónde vas?'));
    await press(getButton('Volver'));
    await waitFor(() => textElement('¿A dónde vas?'));
    for (const label of ['Punto de recogida', '¿A dónde vas?']) {
      const p = painted(textElement(label), '#FFFFFF');
      expect(p.ratio, `${label}: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
    }
  }, 30000);
});

describe('prices of the vehicles', () => {
  it('a slow vehicle does not hold the others back', async () => {
    const releaseTriciclo = hold('triciclo_basico');
    await chooseHotelNacional();

    // The selected one is still on its way; the rest are already priced.
    await waitFor(() => expect(screenText()).toContain('1,885 CUP'));
    expect(screenText()).toContain('580 CUP');
    expect(screenText()).toContain('1,450 CUP');
    expect(screenText()).not.toContain('1,250 CUP');
    expect(loadingCards()).toBe(1);

    await releaseTriciclo();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => expect(loadingCards()).toBe(0));
  }, 30000);

  it('a vehicle without its price yet shows that it is loading', async () => {
    const releaseConfort = hold('auto_confort');
    await chooseHotelNacional();

    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => expect(loadingCards()).toBe(1));
    // Choosing it waits for the price; it does not say the price failed.
    await press(getByText('Confort').closest('[role="button"]') as HTMLElement);
    expect(screenText()).not.toContain('No pudimos calcular la tarifa');
    expect(queryAllButtons('Reintentar')).toHaveLength(0);

    await releaseConfort();
    await waitFor(() => getButton('Solicitar viaje Confort · 1,885 CUP'));
    expect(useRideStore.getState().fareEstimate?.service_type).toBe('auto_confort');
    expect(loadingCards()).toBe(0);
  }, 30000);

  it('a price that could not be calculated stops loading', async () => {
    failing.add('auto_confort');
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => expect(loadingCards()).toBe(0));
    expect(screenText()).not.toContain('1,885 CUP');
  }, 30000);

  it('a late price does not land on a trip that was discarded', async () => {
    const releaseTriciclo = hold('triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => expect(screenText()).toContain('1,885 CUP'));

    await act(async () => { useRideStore.getState().resetDraft(); });
    // Nothing of the discarded trip is on its way, even if its answer never comes.
    expect(useRideStore.getState().pendingFares).toEqual([]);
    await releaseTriciclo();
    expect(useRideStore.getState().allFareEstimates).toBeNull();
    expect(useRideStore.getState().fareEstimate).toBeNull();
  }, 30000);

  it('a vehicle that has its price can be requested while another one is stuck', async () => {
    const releaseTriciclo = hold('triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => expect(screenText()).toContain('580 CUP'));

    await press(getByText('Moto').closest('[role="button"]') as HTMLElement);
    await waitFor(() => expect(isDisabled(getButton('Solicitar viaje Moto · 580 CUP'))).toBe(false));
    expect(useRideStore.getState().pendingFares).toEqual(['triciclo_basico']);

    // The one nobody is looking at fails: no error, and the moto keeps its price.
    failing.add('triciclo_basico');
    await releaseTriciclo();
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    expect(useRideStore.getState().error).toBeNull();
    expect(useRideStore.getState().fareEstimate?.service_type).toBe('moto_standard');
    expect(isDisabled(getButton('Solicitar viaje Moto · 580 CUP'))).toBe(false);
  }, 30000);

  // Cross-review R1. Another payment method prices the same trip again.
  describe('a vehicle that could not be priced again', () => {
    const confortCard = () => getByText('Confort').closest('[role="button"]') as HTMLElement;
    const priceAgain = () => act(async () => { useRideStore.getState().setPaymentMethod('mixed'); });
    const pending = (slugs: string[]) => waitFor(() => expect(useRideStore.getState().pendingFares).toEqual(slugs));
    const expectNoConfort = () => {
      // TG-106: the reason above the button (the error, or a sentence of its own when
      // there is none), and the button tries again.
      expect(document.querySelector('[data-testid="fare-problem"]')?.textContent).toBeTruthy();
      expect(isDisabled(getButton('Reintentar'))).toBe(false);
      expect(screenText()).not.toContain('1,885 CUP');
      expect(useRideStore.getState().fareEstimate).toBeNull();
    };

    beforeEach(async () => {
      await chooseHotelNacional();
      await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
      await pending([]);
      expect(screenText()).toContain('1,885 CUP');
    });

    it('cannot be requested at its old price, with another one still on its way', async () => {
      failing.add('auto_confort');
      const releaseAuto = hold('auto_standard');
      await priceAgain();
      await pending(['auto_standard']);

      await press(confortCard());
      expectNoConfort();
      await releaseAuto();
      await pending([]);
      expectNoConfort();
    }, 30000);

    it('loses it too when it was chosen before its answer', async () => {
      const releaseConfort = hold('auto_confort');
      await priceAgain();
      await pending(['auto_confort']);
      await press(confortCard());
      // TG-106 (#1461): its old price is still shown, so the button says it is
      // updating, not "Calculando"; it stays off until the new answer (TG-79).
      expect(isDisabled(getButton('Actualizando tarifa…'))).toBe(true);

      failing.add('auto_confort');
      await releaseConfort();
      await pending([]);
      expectNoConfort();
    }, 30000);

    it('a price past its time is refused, for every vehicle, and asked for again', async () => {
      const releaseTriciclo = hold('triciclo_basico');
      const old = Date.now() - 6 * 60_000;
      const promoResult = { valid: true, discountAmount: 250 };
      await act(async () => { useRideStore.setState({ fareEstimatedAt: old, promoCode: 'BIENVENIDA', promoResult }); });
      await press(getButton(/^Solicitar viaje Triciclo · /));
      await pending(['triciclo_basico']);
      expect(useRideStore.getState().fareEstimate).toBeNull();
      expect(useRideStore.getState().promoResult).toEqual(promoResult);
      expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);

      await releaseTriciclo();
      await waitFor(() => getButton(/^Solicitar viaje Triciclo · /));
      expect(useRideStore.getState().fareEstimatedAt).toBeGreaterThan(old);
      await waitFor(() => expect(backend.requests.some((r) => r.path.includes('validate_promo_code'))).toBe(true));
    }, 30000);

    it('the selected one keeps its price, and the time it was computed, until it expires', async () => {
      const pricedAt = useRideStore.getState().fareEstimatedAt;
      failing.add('triciclo_basico');
      await priceAgain();
      await pending([]);
      expect(isDisabled(getButton('Solicitar viaje Triciclo · 1,250 CUP'))).toBe(false);
      expect(useRideStore.getState().fareEstimatedAt).toBe(pricedAt);
    }, 30000);
  });

  it('a destination with no service says so at once, with prices still on their way', async () => {
    const releaseTriciclo = hold('triciclo_basico');
    await chooseHotelNacional();
    await waitFor(() => expect(screenText()).toContain('580 CUP'));

    await act(async () => { useRideStore.getState().setDropoff('Miami', { latitude: 25.77, longitude: -80.19 }); });
    await waitFor(() => expect(screenText()).toContain('El destino está fuera de Cuba'));
    expect(loadingCards()).toBe(0);

    await releaseTriciclo();
    expect(useRideStore.getState().allFareEstimates).toBeNull();
    expect(screenText()).toContain('El destino está fuera de Cuba');
  }, 30000);

  it('pricing the same trip again: a vehicle that fails loses its old price, and without connection all stay', async () => {
    await chooseHotelNacional();
    await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
    await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    const priced = () => Object.keys(useRideStore.getState().allFareEstimates ?? {}).sort();
    expect(priced()).toEqual(Object.keys(MIN_FARE).sort());
    /** Another payment method prices the trip again. */
    const priceAgain = async (method: 'mixed' | 'cash') => {
      await act(async () => { useRideStore.getState().setPaymentMethod(method); });
      await waitFor(() => expect(useRideStore.getState().pendingFares).toEqual([]));
    };

    Object.keys(MIN_FARE).forEach((slug) => failing.add(slug));
    await priceAgain('mixed');
    expect(priced()).toEqual(Object.keys(MIN_FARE).sort());

    failing = new Set(['auto_confort']);
    await priceAgain('cash');
    await waitFor(() => expect(priced()).not.toContain('auto_confort'));
    expect(priced()).toHaveLength(Object.keys(MIN_FARE).length - 1);
  }, 30000);
});
