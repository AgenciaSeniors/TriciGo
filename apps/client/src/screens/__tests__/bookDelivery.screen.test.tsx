// ============================================================
// Rider books a delivery on the home screen (TG-9 points 4 and 6).
//
// - Point 4: the app asks the package's measures, like the web, and they count
//   when it decides which vehicles can take the package (dispatch checks them).
// - Point 6: the form follows the web's rules (deliveryFormProblems): a phone
//   typed wrong gets a line under it and blocks the request, and the phone is
//   stored with +53 (send-sms hands it to D7 as stored; in prod the code texts
//   to 8 digits saved without +53 came back un_delivered).
//
// The same setup as bookRide.screen.test.tsx: a real screen, stores, useRide
// and services against a fake backend; only the Mapbox map is left out.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { themeStore } from '@/stores/theme.store';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { painted, textElement } from './renderedContrast';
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
const WAIT_MS = 5000;

const CONFIGS: Record<string, object> = {
  triciclo_basico: { id: '22222222-2222-4222-8222-222222222222', slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true, base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 },
  moto_standard: { id: '44444444-4444-4444-8444-444444444444', slug: 'moto_standard', name_es: 'Moto', is_active: true, base_fare_cup: 200, per_km_rate_cup: 90, per_minute_rate_cup: 8, min_fare_cup: 580, max_passengers: 1 },
  bicicleta_envio: { id: '66666666-6666-4666-8666-666666666666', slug: 'bicicleta_envio', name_es: 'Bicicleta', is_active: true, base_fare_cup: 160, per_km_rate_cup: 72, per_minute_rate_cup: 6.4, min_fare_cup: 464, max_passengers: 0 },
};

const PICKUP_CORNER = { main_street: 'Prado', cross_streets: ['Dragones', 'San José'], municipality: 'Centro Habana' };

// Each vehicle type takes up to 60 cm long, except the triciclo (200 cm).
function capsRow(vehicle_type: string, max_length_cm = 60) {
  return {
    vehicle_type,
    max_weight_kg: 300,
    max_length_cm,
    max_width_cm: 150,
    max_height_cm: 150,
    accepted_categories: ['comida', 'documentos', 'fragil', 'paquete_grande', 'paquete_pequeno'],
    available_count: 5,
  };
}

let backend: FakeSupabase;

function posts(prefix: string): FakeRequest[] {
  return backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith(prefix));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_weather_surge', () => json(1));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([PICKUP_CORNER]));
  backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json([]));
  backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
    json([capsRow('moto'), capsRow('triciclo', 200), capsRow('auto'), capsRow('confort')]),
  );
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = Object.keys(CONFIGS).find((s) => req.path.includes(`slug=eq.${s}`));
    return restRowsResponse(req, slug ? [CONFIGS[slug]] : []);
  });
  backend.onPath('/rest/v1/rides', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: RIDE_ID, created_at: new Date().toISOString() }, { status: 201 });
  });
  backend.onPath('/rest/v1/delivery_details', (req) => {
    if (req.method !== 'POST') return emptyRestResponse(req);
    return json({ ...(req.body as object), id: '55555555-5555-4555-8555-555555555555' }, { status: 201 });
  });
  // TG-117: a delivery and its package details go in one call (00733).
  backend.onPath('/rest/v1/rpc/create_ride_with_delivery', (req) => {
    const { p_ride } = req.body as { p_ride: Record<string, unknown> };
    return json({ ...p_ride, id: RIDE_ID, created_at: new Date().toISOString() });
  });

  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  // TG-106: the booking selects the last vehicle used; these tests were written with Triciclo first.
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

/** Home → "Hotel Nacional" → the delivery service, with its form open. */
async function openDeliveryToHotelNacional() {
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'), WAIT_MS);
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'), WAIT_MS);
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton(/^Solicitar viaje Triciclo/), WAIT_MS);
  await press(getButton(/^Mensajería/));
  await waitFor(() => getField('Descripción del paquete'), WAIT_MS);
}

async function fill(fields: { description?: string; name?: string; phone?: string; weight?: string; length?: string }) {
  if (fields.description !== undefined) await typeInto(getField('Descripción del paquete'), fields.description);
  if (fields.name !== undefined) await typeInto(getField('Nombre'), fields.name);
  if (fields.phone !== undefined) await typeInto(getField('Teléfono del destinatario'), fields.phone);
  if (fields.weight !== undefined) await typeInto(getField('Peso estimado (kg)'), fields.weight);
  if (fields.length !== undefined) await typeInto(getField('Largo (cm)'), fields.length);
}

function requestButton(): HTMLElement {
  return getButton(/^Solicitar|^Completa/);
}

// TG-4: bicycles open first to test accounts, then to everyone.
describe('a delivery by bicycle', () => {
  function bicycleOpenTo({ everyone, testAccount }: { everyone: string | boolean; testAccount: boolean }) {
    backend.onPath('/rest/v1/platform_config', (req) =>
      req.path.includes('bicicleta_public') ? restRowsResponse(req, [{ value: everyone }]) : emptyRestResponse(req),
    );
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ ...RIDER, is_test: testAccount }]));
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([{ ...capsRow('bicicleta'), max_weight_kg: 15 }, capsRow('moto'), capsRow('triciclo', 200), capsRow('auto'), capsRow('confort')]),
    );
  }

  it('is not offered while it is closed', async () => {
    bicycleOpenTo({ everyone: false, testAccount: false });
    await openDeliveryToHotelNacional();
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('bicicleta_public'))).toBe(true), WAIT_MS);
    expect(queryAllButtons(/^Bicicleta/)).toHaveLength(0);
    expect(backend.requests.some((r) => r.path.includes('slug=eq.bicicleta_envio'))).toBe(false);
  }, 30000);

  it('is offered to a test account before everyone else', async () => {
    bicycleOpenTo({ everyone: false, testAccount: true });
    await openDeliveryToHotelNacional();
    // Without a weight it says so: the 15 kg limit needs one.
    await waitFor(() => expect(isDisabled(getButton(/^Bicicleta —/))).toBe(true), WAIT_MS);
    await fill({ weight: '5' });
    await waitFor(() => getButton(/^Bicicleta$/), WAIT_MS);
  }, 30000);

  it('is booked as a delivery at its own price, and never offered for a ride', async () => {
    bicycleOpenTo({ everyone: 'true', testAccount: false });
    await openDeliveryToHotelNacional();
    await fill({ description: 'Una caja', name: 'Ana Pérez', phone: '52223344', weight: '5' });
    // "Acompaño el envío" on, then the bicycle: it has no seat, so the option goes and is sent off.
    const accompany = tr('delivery.accompany', { ns: 'rider' });
    await press(await waitFor(() => getByText(accompany), WAIT_MS));
    // One button, inside the delivery form: the list of rides has none.
    await press(await waitFor(() => getButton(/^Bicicleta$/), WAIT_MS));
    expect(queryAllButtons(/^Bicicleta/)).toHaveLength(1);
    await waitFor(() => expect(screenText()).not.toContain(accompany), WAIT_MS);

    const request = await waitFor(() => {
      const button = requestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, WAIT_MS);
    await press(request);

    await waitFor(() => expect(posts('/rest/v1/rpc/create_ride_with_delivery')).toHaveLength(1), WAIT_MS);
    const { p_ride, p_delivery } = posts('/rest/v1/rpc/create_ride_with_delivery')[0]!.body as {
      p_ride: Record<string, unknown>;
      p_delivery: Record<string, unknown>;
    };
    expect(p_ride).toMatchObject({ ride_mode: 'cargo', service_type: 'bicicleta_envio' });
    expect(p_delivery).toMatchObject({ delivery_vehicle_type: 'bicicleta', estimated_weight_kg: 5, client_accompanies: false });
  }, 30000);

  it('does not take more than 15 kg', async () => {
    bicycleOpenTo({ everyone: true, testAccount: false });
    await openDeliveryToHotelNacional();
    await fill({ weight: '5' });
    await waitFor(() => getButton(/^Bicicleta$/), WAIT_MS);
    await fill({ weight: '16' });
    await waitFor(() => expect(isDisabled(getButton(/^Bicicleta —/))).toBe(true), WAIT_MS);
    expect(isDisabled(getButton(/^Moto$/))).toBe(false);
  }, 30000);
});

describe('rider books a delivery from the home screen', () => {
  // TG-100: a dimmed vehicle still says its name and its price.
  it.each([['light', cubanLight], ['dark', cubanDark]] as const)('every vehicle reads at 4.5:1 or more, also one that cannot take the package (%s)', async (mode, tokens) => {
    try {
      await openDeliveryToHotelNacional();
      await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
      await fill({ length: '100' });
      await waitFor(() => expect(isDisabled(getButton(/^Moto —/))).toBe(true), WAIT_MS);
      const measured: string[] = [];
      const measure = () => {
        for (const name of [/^Moto —/, /^Triciclo$/]) {
          const texts = Array.from(getButton(name).querySelectorAll<HTMLElement>('*')).filter((el) => !el.children.length && el.textContent);
          expect(texts.map((el) => el.textContent).join(' ')).toMatch(/CUP/);
          for (const el of texts) {
            const p = painted(el, tokens.bg.paper);
            if (p.ratio < 4.5) measured.push(`${el.textContent}: ${p.text} on ${p.background}, ${p.ratio.toFixed(2)}`);
          }
        }
      };
      measure();
      await press(getButton(/^Triciclo$/));
      measure();
      // The chosen package category, on the same tint.
      const category = getButton(/^Paquete pequeño$/);
      await press(category);
      const p = painted(textElement('Paquete pequeño'), tokens.bg.paper);
      if (p.ratio < 4.5) measured.push(`${category.textContent}: ${p.text} on ${p.background}, ${p.ratio.toFixed(2)}`);
      expect(measured).toEqual([]);
    } finally {
      themeStore.setState({ resolvedScheme: 'light' } as never);
    }
  }, 30000);

  it('keeps the package form and the request in the booking sheet, anchored at the bottom', async () => {
    await openDeliveryToHotelNacional();
    const sheet = document.querySelector<HTMLElement>('[data-testid="booking-sheet"]')!;
    const style = getComputedStyle(sheet);
    // TG-106 sizes a delivery's sheet (deliverySheetMaxHeight, bookingSheetHelpers.test.ts):
    // it grows for the long form and keeps the band where the trip shows, so it never reaches the top.
    expect(style.bottom).toBe('0px');
    expect(style.top).toBe('');
    expect(sheet.contains(getField('Descripción del paquete'))).toBe(true);
    expect(sheet.contains(requestButton())).toBe(true);
  }, 30000);

  it('a phone with a digit missing gets a line under it and the request stays off', async () => {
    await openDeliveryToHotelNacional();
    await fill({ description: 'Una caja', name: 'Ana Pérez', phone: '5222334' });

    await waitFor(() => expect(screenText()).toContain(tr('delivery.phone_invalid', { ns: 'rider' })), WAIT_MS);
    expect(screenText()).toContain(tr('delivery.fix_hint', { ns: 'rider' }));
    expect(isDisabled(requestButton())).toBe(true);
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  }, 30000);

  it('a description past the limit says so under the field, and the request stays off', async () => {
    await openDeliveryToHotelNacional();
    expect(getField('Descripción del paquete').getAttribute('maxlength')).toBe('1000');
    expect(getField('Nombre').getAttribute('maxlength')).toBe('200');
    // A pasted text can get past maxLength on some keyboards: the field explains the limit.
    await fill({ description: 'x'.repeat(1001), name: 'Ana Pérez', phone: '52223344' });

    await waitFor(() => expect(screenText()).toContain(tr('delivery.description_too_long', { ns: 'rider', max: 1000 })), WAIT_MS);
    expect(isDisabled(requestButton())).toBe(true);
    expect(posts('/rest/v1/rides')).toHaveLength(0);
  }, 30000);

  it('a recipient name past the limit says so under the field', async () => {
    await openDeliveryToHotelNacional();
    await fill({ description: 'Una caja', name: 'A'.repeat(201), phone: '52223344' });

    await waitFor(() => expect(screenText()).toContain(tr('delivery.name_too_long', { ns: 'rider', max: 200 })), WAIT_MS);
    expect(isDisabled(requestButton())).toBe(true);
  }, 30000);

  it('a package longer than a moto takes rules the moto out, and the triciclo stays', async () => {
    await openDeliveryToHotelNacional();
    await fill({ length: '70' });

    await waitFor(() => expect(isDisabled(getButton(/^Moto —/))).toBe(true), WAIT_MS);
    expect(getButton(/^Moto —/).getAttribute('aria-label')).toContain('Excede largo máximo');
    expect(isDisabled(getButton(/^Triciclo$/))).toBe(false);
  }, 30000);

  it('stores the phone with +53, the measures and the weight typed with a comma', async () => {
    await openDeliveryToHotelNacional();
    await fill({ description: '  Una caja de zapatos ', name: ' Ana Pérez ', phone: '5222 3344', weight: '2,5', length: '40.2' });

    const request = await waitFor(() => {
      const button = requestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, WAIT_MS);
    await press(request);

    // The ride and its package details go in one call (TG-117, 00733).
    await waitFor(() => expect(posts('/rest/v1/rpc/create_ride_with_delivery')).toHaveLength(1), WAIT_MS);
    const { p_ride, p_delivery } = posts('/rest/v1/rpc/create_ride_with_delivery')[0]!.body as {
      p_ride: Record<string, unknown>;
      p_delivery: Record<string, unknown>;
    };
    expect(p_delivery).toMatchObject({
      package_description: 'Una caja de zapatos',
      recipient_name: 'Ana Pérez',
      recipient_phone: '+5352223344',
      estimated_weight_kg: 2.5,
      package_length_cm: 41,
      delivery_vehicle_type: 'moto',
    });
    expect(p_ride).toMatchObject({ ride_mode: 'cargo', service_type: 'moto_standard' });
    expect(posts('/rest/v1/rides')).toHaveLength(0);
    expect(posts('/rest/v1/delivery_details')).toHaveLength(0);
  }, 30000);
});

// TG-150: on an iPhone the keyboard covered the recipient and the phone, and the list inside the sheet
// could not scroll them into view. The sheet rises with the keyboard. jsdom has no layout: the test says
// where the screen is (measureInWindow) and plays the keyboard event of an iPhone 17.
describe('the delivery form and the keyboard on an iPhone', () => {
  it('the sheet with the form sits on the keyboard while it is open', async () => {
    const listeners = new Map<string, Array<(e: unknown) => void>>();
    const spy = vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, l: (e: unknown) => void) => {
      listeners.set(name, [...(listeners.get(name) ?? []), l]);
      return { remove: () => undefined };
    }) as never);
    const os = Platform.OS;
    (Platform as { OS: string }).OS = 'ios';
    try {
      await openDeliveryToHotelNacional();
      const sheet = document.querySelector('[data-testid="booking-sheet"]') as HTMLElement;
      const screen = sheet.parentElement as HTMLElement & { measureInWindow: unknown };
      // The booking screen ends on the tab bar.
      screen.measureInWindow = (cb: (x: number, y: number, w: number, h: number) => void) => cb(0, 0, 402, 780);
      expect(getComputedStyle(sheet).bottom).toBe('0px');

      const play = (name: string) => act(async () => {
        listeners.get(name)?.forEach((l) => l({ duration: 250, endCoordinates: { screenY: 538, height: 336 } }));
      });
      await play('keyboardWillShow');
      expect(getComputedStyle(sheet).bottom).toBe('242px');
      // Over the address card and the map's buttons (30 at most), not under them.
      expect(Number(getComputedStyle(sheet).zIndex)).toBeGreaterThan(30);
      await play('keyboardWillHide');
      expect(getComputedStyle(sheet).bottom).toBe('0px');
    } finally {
      (Platform as { OS: string }).OS = os;
      spy.mockRestore();
    }
  }, 30000);
});

// TG-100 round 2 (B3): the placeholders of the package form, painted on their
// own field in each theme. In dark they used ink.subtle (#6B7F8F, 4.29:1 on
// the #11172A field).
describe.each([
  ['light', cubanLight],
  ['dark', cubanDark],
] as const)('delivery form placeholders, %s theme', (mode, tokens) => {
  it('every placeholder reads at 4.5:1 or more on its field', async () => {
    themeStore.setState({ resolvedScheme: mode } as never);
    try {
      await openDeliveryToHotelNacional();
      await act(async () => { themeStore.setState({ resolvedScheme: mode } as never); });
      const fields = ['Nombre', 'Teléfono del destinatario', 'Descripción del paquete', 'Peso estimado (kg)', 'Largo (cm)', 'Instrucciones especiales (opcional)'];
      for (const name of fields) {
        const field = getField(name);
        const placeholder = field.style.getPropertyValue('--placeholderTextColor');
        expect(placeholder, `${name} has a placeholder colour`).not.toBe('');
        const p = painted(field, tokens.bg.paper, placeholder);
        expect(p.ratio, `${mode} ${name}: ${p.text} on ${p.background}`).toBeGreaterThanOrEqual(4.5);
      }
    } finally {
      themeStore.setState({ resolvedScheme: 'light' } as never);
    }
  }, 30000);
});
