// ============================================================
// TG-105: the rider's search panel never shows a Plus code or a coordinate,
// and "Home" reads "Casa" (screen audit 2026-12-08, captures 13, 35, func/01,
// pas2/01).
//
// The real AddressSearchInput, @tricigo/utils and the provider mapping run
// against a fake backend over HTTP: search-places-google answers the way the
// Google Edge Function does today (its 30-day cache still holds the raw text),
// and get_nearest_cross_streets gives the corner the server knows.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { AddressSearchInput } from '@/components/AddressSearchInput';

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

// The corner of Línea and G, as street_intersections stores it: Avenida de
// los Presidentes has two carriageways, so it comes back twice.
const LINEA_Y_G = {
  main_street: 'Línea',
  cross_streets: ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes'],
  municipality: 'Plaza de la Revolución',
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([LINEA_Y_G]));
  await backend.signIn(RIDER);
});

describe('stored places in the idle panel (TG-105)', () => {
  it('"Home" saved without an address shows as Casa, never with coordinates', async () => {
    await renderScreen(AddressSearchInput, {
      onSelect: vi.fn(),
      autoExpand: true,
      savedLocations: [{ label: 'Home', kind: 'home', address: '37.42200, -122.08406', latitude: 37.422, longitude: -122.08406 }],
      recentAddresses: [],
    });
    await waitFor(() => getByText('Casa'));
    const text = screenText();
    expect(text).toContain('Punto en el mapa');
    expect(text).not.toContain('37.42200');
    expect(text).not.toContain('-122.08406');
    expect(text).not.toMatch(/\bHome\b/);
  });

  it('a recent saved with a Plus code shows and commits the cleaned address', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, {
      onSelect,
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [
        { address: '4JG2+X45, La Habana, Cuba', latitude: 23.1386, longitude: -82.3982, timestamp: Date.now() },
        { address: '402 Cuba, La Habana, Cuba', latitude: 23.1382, longitude: -82.3509, timestamp: Date.now() },
      ],
    });
    await waitFor(() => getByText('Recientes'));
    const text = screenText();
    expect(text).not.toContain('4JG2+X45');
    expect(text).toContain('Calle Cuba #402, La Habana');
    expect(text).not.toContain('402 Cuba');

    await press(getByText('Calle Cuba #402, La Habana'));
    expect(onSelect).toHaveBeenCalledWith('Calle Cuba #402, La Habana', { latitude: 23.1382, longitude: -82.3509 }, expect.anything());
  });
});

describe('Google results in the search list (TG-105)', () => {
  it('a venue whose address is a Plus code gets the Cuban corner, never the code', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [
        { address: '4JG2+X45, La Habana, Cuba', place_name: 'Café Fortuna', latitude: 23.1386, longitude: -82.3982, matchedCategory: 'cafe', source: 'google' },
        { address: '4JVC+HR3', place_name: '4JVC+HR3', latitude: 23.15, longitude: -82.37, matchedCategory: 'plus_code', source: 'google' },
      ],
    }));
    await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'fortuna');

    await waitFor(() => getByText('Café Fortuna'), 8000);
    await waitFor(() => expect(screenText()).toContain('Línea y Avenida de los Presidentes (Calle G)'), 8000);
    const text = screenText();
    expect(text).not.toContain('4JG2+X45');
    expect(text).not.toContain('4JVC+HR3');
    // Never a block between a street and itself.
    expect(text).not.toContain('e/ Avenida de los Presidentes (Calle G) y Avenida de los Presidentes');
  }, 20000);
});
