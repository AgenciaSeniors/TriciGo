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

import { useState } from 'react';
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

  // Cross-review round 4: text the app keeps may be a label "name, address".
  it('a recent venue label whose name starts with a number keeps its name, shown and picked', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, {
      onSelect,
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [{ address: '212 Café, Obispo, La Habana, Cuba', latitude: 23.1395, longitude: -82.351, timestamp: Date.now() }],
    });
    await waitFor(() => getByText('Recientes'));
    expect(screenText()).toContain('212 Café, Obispo, La Habana');
    expect(screenText()).not.toContain('Calle Café');

    await press(getByText('212 Café, Obispo, La Habana'));
    expect(onSelect.mock.calls[0]![0]).toBe('212 Café, Obispo, La Habana');
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('Calle Café');
  });

  it('a saved place whose address starts with a venue number keeps it, shown and picked', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, {
      onSelect,
      autoExpand: true,
      savedLocations: [{ label: 'El café', address: '212 Café, Obispo, La Habana', latitude: 23.1395, longitude: -82.351 }],
      recentAddresses: [],
    });
    await waitFor(() => getByText('El café'));
    expect(screenText()).toContain('212 Café, Obispo, La Habana');
    expect(screenText()).not.toContain('Calle Café');

    await press(getByText('El café'));
    expect(onSelect.mock.calls[0]![0]).toBe('212 Café, Obispo, La Habana');
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('Calle Café');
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

// Cross-review round 1 (TG-105).
describe('cross-review round 1 (TG-105)', () => {
  it('R1: picking the street address "402 Cuba" never commits "402 Cuba"', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: '402 Cuba, La Habana, Cuba', place_name: '402 Cuba', latitude: 23.1382, longitude: -82.3509, matchedCategory: 'street_address', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'cuba 402');

    await waitFor(() => getByText('Calle Cuba #402'), 8000);
    expect(screenText()).not.toContain('402 Cuba');
    await press(getByText('Calle Cuba #402'));
    expect(onSelect).toHaveBeenCalled();
    expect(onSelect.mock.calls[0]![0]).toBe('Calle Cuba #402, La Habana');
    // The background label upgrade keeps the house number, in front of the corner.
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2), 8000);
    expect(onSelect.mock.calls[1]![0]).toBe('Calle Cuba #402, Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución');
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('402 Cuba');
  }, 20000);

  it('R1 (round 2): "402 Santa Catalina, 10 de Octubre" is committed once, the Cuban way', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: '402 Santa Catalina, 10 de Octubre, La Habana, Cuba', place_name: '402 Santa Catalina', latitude: 23.1003, longitude: -82.3664, matchedCategory: 'street_address', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'santa catalina 402');

    await waitFor(() => getByText('Calle Santa Catalina #402'), 8000);
    expect(screenText()).not.toContain('402 Santa Catalina');
    await press(getByText('Calle Santa Catalina #402'));
    expect(onSelect.mock.calls[0]![0]).toBe('Calle Santa Catalina #402, 10 de Octubre, La Habana');
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2), 8000);
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('402 Santa Catalina');
  }, 20000);

  it('R1 (round 3): "402 Santa Catalina, San Rafael" (a barrio that is also a street) is committed once, the Cuban way', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: '402 Santa Catalina, San Rafael, La Habana, Cuba', place_name: '402 Santa Catalina', latitude: 23.1003, longitude: -82.3664, matchedCategory: 'street_address', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [] });
    await typeInto(getField('Buscar dirección...'), 'santa catalina 402');

    await waitFor(() => getByText('Calle Santa Catalina #402'), 8000);
    expect(screenText()).not.toContain('402 Santa Catalina');
    await press(getByText('Calle Santa Catalina #402'));
    expect(onSelect.mock.calls[0]![0]).toBe('Calle Santa Catalina #402, San Rafael, La Habana');
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2), 8000);
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('402 Santa Catalina');
  }, 20000);

  function SelectedHarness({ home, selected }: { home: { address: string; latitude: number; longitude: number }; selected: Array<{ address: string; point: unknown }> }) {
    const [address, setAddress] = useState<string | null>(null);
    return (
      <AddressSearchInput
        autoExpand
        selectedAddress={address}
        onSelect={(value: string, point: unknown) => { selected.push({ address: value, point }); setAddress(value); }}
        savedLocations={[{ label: 'Home', kind: 'home', ...home }]}
        recentAddresses={[]}
      />
    );
  }

  it('R2: without a geocoder, picking Casa saved as a coordinate shows "Punto en el mapa" and keeps the point', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    // The emulator's California fix, and a Cuban point more than 5 km from every preset.
    for (const home of [
      { address: '37.42200, -122.08406', latitude: 37.422, longitude: -122.08406 },
      { address: '21.50000, -78.90000', latitude: 21.5, longitude: -78.9 },
    ]) {
      const selected: Array<{ address: string; point: unknown }> = [];
      const screen = await renderScreen(SelectedHarness, { home, selected });
      await press(getByText('Casa'));
      await waitFor(() => expect(selected.length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 300));
      const text = screenText();
      expect(text).toContain('Punto en el mapa');
      expect(text).not.toContain(home.address);
      expect(selected[0]!.point).toEqual({ latitude: home.latitude, longitude: home.longitude });
      await screen.unmount();
    }
  });

  it('R2: with a geocoder, neither the coordinate nor "Cerca de" is written in front of the resolved address', async () => {
    // Far from every preset (committed as the coordinate), and near one (committed as "Cerca de …").
    for (const home of [
      { address: '23.07000, -82.43000', latitude: 23.07, longitude: -82.43 },
      { address: '23.13860, -82.39820', latitude: 23.1386, longitude: -82.3982 },
    ]) {
      const selected: Array<{ address: string; point: unknown }> = [];
      const screen = await renderScreen(SelectedHarness, { home, selected });
      await press(getByText('Casa'));
      await waitFor(() => expect(selected.length).toBe(2), 8000);
      expect(selected[1]!.address).toBe('Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución');
      expect(screenText()).not.toContain(home.address);
      expect(screenText()).not.toContain('Cerca de');
      await screen.unmount();
    }
  });
});

// Cross-review round 5: rows went for being close, and the only precise thing
// a row or a stored text had (a house number, a Plus code) got lost.
describe('cross-review round 5 (TG-105)', () => {
  const google = (rows: Array<Record<string, unknown>>) =>
    backend.onFunction('search-places-google', () => json({ source: 'cache', data: rows.map((r) => ({ source: 'google', ...r })) }));
  const search = async (text: string, props: Record<string, unknown> = {}) => {
    const onSelect = vi.fn();
    const screen = await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, savedLocations: [], recentAddresses: [], ...props });
    await typeInto(getField('Buscar dirección...'), text);
    return { onSelect, screen };
  };

  it('R1: two houses 11 m apart both show, named by Google or by their address alone', async () => {
    for (const row of [
      (n: number) => ({ address: `${n} Calle 23, La Habana, Cuba`, place_name: `${n} Calle 23`, matchedCategory: 'street_address' }),
      (n: number) => ({ address: `Calle 23 #${n}`, place_name: `Calle 23 #${n}`, matchedCategory: 'street_address' }),
    ]) {
      google([{ ...row(100), latitude: 23.13, longitude: -82.39 }, { ...row(110), latitude: 23.1301, longitude: -82.39 }]);
      const screen = await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, savedLocations: [], recentAddresses: [] });
      await typeInto(getField('Buscar dirección...'), 'calle 23 100');
      await waitFor(() => expect(screenText()).toContain('Calle 23 #100'), 8000);
      expect(screenText()).toContain('Calle 23 #110');
      // The street line of the point has no number and never replaces one.
      await new Promise((r) => setTimeout(r, 300));
      expect(screenText()).toContain('Calle 23 #100');
      expect(screenText()).toContain('Calle 23 #110');
      await screen.unmount();
    }
  }, 30000);

  it('R1: two recent houses 11 m apart both match the search', async () => {
    google([]);
    await search('calle 23', {
      recentAddresses: [
        { address: 'Calle 23 #100, Vedado, La Habana', latitude: 23.13, longitude: -82.39, timestamp: Date.now() },
        { address: 'Calle 23 #110, Vedado, La Habana', latitude: 23.1301, longitude: -82.39, timestamp: Date.now() },
      ],
    });
    await waitFor(() => expect(screenText()).toContain('Calle 23 #100'), 8000);
    expect(screenText()).toContain('Calle 23 #110');
  }, 20000);

  it('the corner the rider typed comes first once, and the café on it stays', async () => {
    const CORNER = { latitude: 23.13, longitude: -82.39 };
    backend.onPath('/rest/v1/rpc/find_intersection_point', () => json([{ ...CORNER, address: 'Calle 23 y Calle 12' }]));
    google([
      { address: 'Calle 23 y 12, Vedado, La Habana, Cuba', place_name: 'Cafetería La Pelota', matchedCategory: 'cafe', latitude: 23.1302, longitude: -82.39 },
      { address: 'Calle 12 y Calle 23, La Habana, Cuba', place_name: 'Calle 12 y Calle 23', matchedCategory: 'intersection', latitude: 23.1302, longitude: -82.39 },
    ]);
    await search('23 y 12');
    await waitFor(() => expect(screenText()).toContain('Cafetería La Pelota'), 8000);
    expect(screenText()).toContain('Calle 23 y Calle 12');
    expect(screenText()).not.toContain('Calle 12 y Calle 23');
  }, 20000);

  it('a house number from history stays in front of the street line the upgrade brings', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, {
      onSelect,
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [{ address: '402 Cuba, La Habana, Cuba', latitude: 23.1382, longitude: -82.3509, timestamp: Date.now() }],
    });
    await waitFor(() => getByText('Recientes'));
    await press(getByText('Calle Cuba #402, La Habana'));
    await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2), 8000);
    expect(onSelect.mock.calls[1]![0]).toBe('Calle Cuba #402, Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución');
  }, 20000);

  it('a venue keeps its house number when the upgrade brings its corner', async () => {
    google([{ address: '104 Calle 23, La Habana, Cuba', place_name: 'Cafetería La Pelota', matchedCategory: 'cafe', latitude: 23.13, longitude: -82.39 }]);
    // The server may know the venue too: its name is not written twice.
    for (const poi of [[], [{ name: 'Cafetería La Pelota', distance_m: 3 }]]) {
      backend.onPath('/rest/v1/rpc/lookup_nearest_poi_ranked', () => json(poi));
      const { onSelect, screen } = await search('pelota');
      await press(await waitFor(() => getByText('Cafetería La Pelota'), 8000));
      expect(onSelect.mock.calls[0]![0]).toBe('Cafetería La Pelota, Calle 23 #104, La Habana');
      await waitFor(() => expect(onSelect).toHaveBeenCalledTimes(2), 8000);
      expect(onSelect.mock.calls[1]![0]).toBe('Cafetería La Pelota, Calle 23 #104, Línea y Avenida de los Presidentes (Calle G), Plaza de la Revolución');
      await screen.unmount();
    }
  }, 30000);

  it('a stored address with its number and its block is already complete', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, {
      onSelect,
      autoExpand: true,
      savedLocations: [],
      recentAddresses: [{ address: '23 No. 1206 e/ 12 y 14, Vedado', latitude: 23.1282, longitude: -82.3989, timestamp: Date.now() }],
    });
    await waitFor(() => getByText('Recientes'));
    await press(getByText('23 No. 1206 e/ 12 y 14, Vedado'));
    await new Promise((r) => setTimeout(r, 500));
    expect(onSelect.mock.calls.map((c) => c[0])).toEqual(['23 No. 1206 e/ 12 y 14, Vedado']);
  }, 20000);

  it('R2: a Google row without a street, picked before (or without) its street line, is something the server resolves', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    google([
      { address: '4JG2+X45, Baracoa, Cuba', place_name: '4JG2+X45', matchedCategory: 'plus_code', latitude: 20.35, longitude: -74.5 },
      { address: '4JG2+X46, Baracoa, Cuba', place_name: 'Finca El Mangal', matchedCategory: 'restaurant', latitude: 20.36, longitude: -74.52 },
    ]);
    const first = await search('baracoa');
    await waitFor(() => getByText('Finca El Mangal'), 8000);
    expect(screenText()).not.toContain('+X4');
    await press(getByText('Finca El Mangal'));
    // The venue's name leads, so the server leaves the text alone.
    expect(first.onSelect.mock.calls[0]![0]).toBe('Finca El Mangal, cerca de Baracoa');
    await first.screen.unmount();

    const { onSelect } = await search('baracoa');
    const rows = await waitFor(() => {
      const hits = Array.from(document.querySelectorAll('*')).filter((el) => el.children.length === 0 && el.textContent === 'Cerca de Baracoa');
      expect(hits.length).toBeGreaterThan(0);
      return hits;
    }, 8000);
    await press(rows[0] as HTMLElement);
    await waitFor(() => expect(onSelect).toHaveBeenCalled(), 8000);
    expect(onSelect.mock.calls[0]![0]).toBe('Cerca de Baracoa');
    expect(onSelect.mock.calls[0]![1]).toEqual({ latitude: 20.35, longitude: -74.5 });
  }, 30000);
});
