// ============================================================
// /book with a delivery (TG-9 point 2). The web let the rider pick any of the
// four vehicles for a delivery, also one that no driver could carry: dispatch
// skips a vehicle under the package's weight, measures or category (00524), so
// that delivery got zero offers and searched until the watchdog cancelled it.
// Now the page reads get_cargo_vehicle_caps, like the rider app, and disables
// the vehicles that cannot take the package, with the reason under them. If
// the read fails, nothing is blocked: the server still filters.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams('service=mensajeria'),
  usePathname: () => '/book',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

// The map is Mapbox GL, which needs a real browser.
vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '7a7d1c43-2b0e-4f0b-9d5e-3f6f6f1a2b01', phone: '+5355550199' };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import BookPage from '@/app/book/page';
import { getRequestButton } from './requestButton';

const WAIT_MS = 2000;

function capsRow(vehicle_type: string, over: Record<string, unknown> = {}) {
  return {
    vehicle_type,
    max_weight_kg: 300,
    max_length_cm: 200,
    max_width_cm: 150,
    max_height_cm: 150,
    accepted_categories: ['comida', 'documentos', 'fragil', 'paquete_grande', 'paquete_pequeno'],
    available_count: 5,
    ...over,
  };
}

// The moto fare config, so the page can price the delivery it would book.
const MOTO_CONFIG = {
  id: '9b0e7f3a-5c1d-4e2f-8a6b-0c1d2e3f4a5b',
  slug: 'moto_standard',
  name_es: 'Moto',
  is_active: true,
  base_fare_cup: 200,
  per_km_rate_cup: 90,
  per_minute_rate_cup: 8,
  min_fare_cup: 580,
  max_passengers: 1,
};

let backend: FakeSupabase;

function vehicleButton(label: string): HTMLElement {
  return getButton(new RegExp(`^${label}\\b`));
}

beforeEach(async () => {
  window.history.replaceState({}, '', '/book?service=mensajeria');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(RIDER);
});

afterEach(() => {
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

// TG-4: bicycles open first to test accounts, then to everyone.
describe('web /book, the bicycle', () => {
  function bicycleOpenTo(everyone: string | boolean, testAccount: boolean) {
    backend.onPath('/rest/v1/platform_config', (req) =>
      req.path.includes('bicicleta_public') ? restRowsResponse(req, [{ value: everyone }]) : emptyRestResponse(req),
    );
    backend.onPath('/rest/v1/users', (req) => restRowsResponse(req, [{ id: RIDER.id, is_test: testAccount }]));
    // A bicycle is registered: without one the option stays off (no_vehicles_available).
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('bicicleta', { max_weight_kg: 15 }), capsRow('moto'), capsRow('triciclo'), capsRow('auto'), capsRow('confort')]),
    );
  }

  it('is not shown while it is closed', async () => {
    bicycleOpenTo(false, false);
    await renderScreen(BookPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('is_test'))).toBe(true), WAIT_MS);
    vehicleButton('Moto');
    expect(queryAllButtons(/^Bicicleta\b/)).toHaveLength(0);
  });

  it.each([['true', false], [false, true]])('is shown when open to everyone or for a test account', async (everyone, testAccount) => {
    bicycleOpenTo(everyone, testAccount);
    await renderScreen(BookPage);
    await waitFor(() => vehicleButton('Bicicleta'), WAIT_MS);
    // Without a weight a bicycle cannot be chosen: the 15 kg limit needs one.
    expect(isDisabled(vehicleButton('Bicicleta'))).toBe(true);
    await typeInto(getField('0.5'), '5');
    await waitFor(() => expect(isDisabled(vehicleButton('Bicicleta'))).toBe(false), WAIT_MS);
    await press(vehicleButton('Bicicleta'));
    expect(vehicleButton('Bicicleta').getAttribute('aria-pressed')).toBe('true');
    await typeInto(getField('0.5'), '16');
    await waitFor(() => expect(isDisabled(vehicleButton('Bicicleta'))).toBe(true), WAIT_MS);
  });

  it('drops "Voy con el envío" when the bicycle is chosen: it has no seat', async () => {
    bicycleOpenTo('true', false);
    await renderScreen(BookPage);
    const accompany = tr('book.delivery_accompany_title', { ns: 'web' });
    await waitFor(() => expect(screenText()).toContain(accompany), WAIT_MS);
    await typeInto(getField('0.5'), '5');
    await waitFor(() => expect(isDisabled(vehicleButton('Bicicleta'))).toBe(false), WAIT_MS);
    await press(vehicleButton('Bicicleta'));
    await waitFor(() => expect(screenText()).not.toContain(accompany), WAIT_MS);
  });

  it('going back from the bicycle to the moto does not bring "Voy con el envío" back unasked', async () => {
    bicycleOpenTo('true', false);
    await renderScreen(BookPage);
    const accompany = tr('book.delivery_accompany_title', { ns: 'web' });
    const toggle = () => getButton(new RegExp(accompany));
    await waitFor(() => toggle(), WAIT_MS);
    await press(toggle());
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    await typeInto(getField('0.5'), '5');
    await waitFor(() => expect(isDisabled(vehicleButton('Bicicleta'))).toBe(false), WAIT_MS);
    await press(vehicleButton('Bicicleta'));
    await waitFor(() => expect(screenText()).not.toContain(accompany), WAIT_MS);
    await press(vehicleButton('Moto'));
    await waitFor(() => expect(toggle().getAttribute('aria-pressed')).toBe('false'), WAIT_MS);
  });

  it('asks the map for nearby bicycles once the bicycle is chosen', async () => {
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
    }));
    bicycleOpenTo('true', false);
    await renderScreen(BookPage);
    const nearbyTypes = () => backend.requests
      .filter((r) => r.path.endsWith('/rpc/find_nearby_vehicles'))
      .map((r) => (r.body as { p_vehicle_type?: string | null } | null)?.p_vehicle_type ?? null);
    await waitFor(() => expect(nearbyTypes()).toContain(null), WAIT_MS);
    await waitFor(() => vehicleButton('Bicicleta'), WAIT_MS);
    await typeInto(getField('0.5'), '5');
    await waitFor(() => expect(isDisabled(vehicleButton('Bicicleta'))).toBe(false), WAIT_MS);
    await press(vehicleButton('Bicicleta'));
    await waitFor(() => expect(nearbyTypes()).toContain('bicicleta'), WAIT_MS);
  });
});

describe('web /book, delivery vehicles', () => {
  it('disables a vehicle the package does not fit, with the reason under the buttons', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto', { max_weight_kg: 20 }), capsRow('triciclo'), capsRow('auto'), capsRow('confort')]),
    );
    await renderScreen(BookPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('/rpc/get_cargo_vehicle_caps'))).toBe(true), WAIT_MS);

    expect(isDisabled(vehicleButton('Moto'))).toBe(false);
    await typeInto(getField('0.5'), '30');

    await waitFor(() => expect(isDisabled(vehicleButton('Moto'))).toBe(true), WAIT_MS);
    expect(isDisabled(vehicleButton('Triciclo'))).toBe(false);
    expect(screenText()).toContain('Moto: excede peso máximo');
  });

  it('keeps Auto open when only a Confort can carry the package, as dispatch does', async () => {
    // An Auto delivery (auto_standard) is offered to auto and confort drivers.
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([
        capsRow('moto', { max_weight_kg: 20 }),
        capsRow('triciclo', { max_weight_kg: 20 }),
        capsRow('auto', { max_weight_kg: 20 }),
        capsRow('confort', { max_weight_kg: 300 }),
      ]),
    );
    await renderScreen(BookPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('/rpc/get_cargo_vehicle_caps'))).toBe(true), WAIT_MS);

    await typeInto(getField('0.5'), '30');

    await waitFor(() => expect(isDisabled(vehicleButton('Moto'))).toBe(true), WAIT_MS);
    expect(isDisabled(vehicleButton('Auto'))).toBe(false);
    expect(isDisabled(vehicleButton('Confort'))).toBe(false);
    expect(screenText()).not.toContain('Auto: excede peso máximo');
  });

  it('reads the capabilities again when the tab comes back after a minute', async () => {
    let rows: unknown[] = [];
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () => json(rows));
    const reads = () => backend.requests.filter((r) => r.path.endsWith('/rpc/get_cargo_vehicle_caps')).length;
    await renderScreen(BookPage);
    await waitFor(() => expect(isDisabled(vehicleButton('Moto'))).toBe(true), WAIT_MS);
    expect(reads()).toBe(1);

    // Drivers with cargo vehicles connect while the page stays open.
    rows = [capsRow('moto'), capsRow('triciclo'), capsRow('auto'), capsRow('confort')];
    window.dispatchEvent(new Event('focus'));
    await new Promise((r) => setTimeout(r, 50));
    expect(reads()).toBe(1); // a fresh read is not repeated on every focus

    const realNow = Date.now.bind(Date);
    const now = vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 61_000);
    try {
      window.dispatchEvent(new Event('focus'));
      await waitFor(() => expect(isDisabled(vehicleButton('Moto'))).toBe(false), WAIT_MS);
      expect(reads()).toBe(2);
    } finally {
      now.mockRestore();
    }
  });

  it('a vehicle type with no cargo vehicles cannot be picked', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto'), capsRow('triciclo'), capsRow('auto')]),
    );
    await renderScreen(BookPage);

    await waitFor(() => expect(isDisabled(vehicleButton('Confort'))).toBe(true), WAIT_MS);
    expect(screenText()).toContain('Confort: sin vehículos disponibles');
    await press(vehicleButton('Confort'));
    expect(vehicleButton('Confort').getAttribute('aria-pressed')).toBe('false');
  });

  it('says so when no vehicle can take the package', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto'), capsRow('triciclo'), capsRow('auto'), capsRow('confort')]),
    );
    await renderScreen(BookPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('/rpc/get_cargo_vehicle_caps'))).toBe(true), WAIT_MS);

    await typeInto(getField('0.5'), '400');

    await waitFor(() => expect(screenText()).toContain(tr('book.delivery_no_vehicle_fits', { ns: 'web' })), WAIT_MS);
    for (const label of ['Moto', 'Triciclo', 'Auto', 'Confort']) expect(isDisabled(vehicleButton(label))).toBe(true);
  });

  it('blocks nothing when the capabilities cannot be read', async () => {
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json({ code: 'XX000', message: 'upstream connect error' }, { status: 503 }),
    );
    await renderScreen(BookPage);
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('/rpc/get_cargo_vehicle_caps'))).toBe(true), WAIT_MS);

    await typeInto(getField('0.5'), '400');

    for (const label of ['Moto', 'Triciclo', 'Auto', 'Confort']) expect(isDisabled(vehicleButton(label))).toBe(false);
    expect(screenText()).not.toContain(tr('book.delivery_no_vehicle_fits', { ns: 'web' }));
  });

  it('does not book with a vehicle the package stopped fitting', async () => {
    // A trip the page restores on load (the "Cambiar a Moto" draft): El
    // Capitolio to the Hotel Nacional, so there is a price and "Solicitar".
    sessionStorage.setItem('tricigo_book_draft', JSON.stringify({
    owner: RIDER.id,
      pickup: { label: 'El Capitolio', address: 'Paseo del Prado', latitude: 23.1352, longitude: -82.3597 },
      dropoff: { label: 'Hotel Nacional', address: 'Calle 21 y O', latitude: 23.1426, longitude: -82.381 },
    }));
    backend.onPath('/rest/v1/service_type_configs', (req) =>
      restRowsResponse(req, req.path.includes('slug=eq.moto_standard') ? [MOTO_CONFIG] : []),
    );
    backend.onPath('/rest/v1/rpc/get_cargo_vehicle_caps', () =>
      json([capsRow('moto', { max_weight_kg: 20 }), capsRow('triciclo'), capsRow('auto'), capsRow('confort')]),
    );
    await renderScreen(BookPage);
    const request = await waitFor(() => {
      const button = getRequestButton();
      expect(isDisabled(button)).toBe(false);
      return button;
    }, WAIT_MS);

    // Moto is the default delivery vehicle; 30 kg is more than any moto takes.
    // The rest of the form is complete (the description is required, TG-9 point 6).
    await typeInto(getField('¿Qué envías?'), 'Una caja');
    await typeInto(getField('Nombre completo'), 'Ana Pérez');
    await typeInto(getField('+53 5XXXXXXX o 6XXXXXXX'), '+5352223344');
    await typeInto(getField('0.5'), '30');
    await waitFor(() => expect(isDisabled(vehicleButton('Moto'))).toBe(true), WAIT_MS);
    expect(vehicleButton('Moto').getAttribute('aria-pressed')).toBe('true');

    await press(request);

    expect(screenText()).toContain(tr('book.delivery_vehicle_blocked', { ns: 'web' }));
    expect(backend.requests.filter((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toHaveLength(0);
  });
});
