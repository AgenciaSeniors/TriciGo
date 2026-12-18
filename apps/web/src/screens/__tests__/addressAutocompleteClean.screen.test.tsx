// ============================================================
// TG-105, cross-review round 1: the web search box (AddressAutocomplete)
// cleans Google's text like the app does.
//
// R4: a Google row whose address was a Plus code (the Edge Function's 30-day
// cache and older deploys still serve it raw) gets the Cuban street line of its
// own point, a corner included, and keeps its venue name and coordinates.
// R1: the house the Edge Function wrote the Cuban way is shown and committed so.
//
// The real component, @tricigo/utils and the provider mapping run against a
// fake backend over HTTP.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { enrichWithCrossStreets } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };

// A block of Línea, as street_intersections stores it.
const LINEA = {
  main_street: 'Línea',
  cross_streets: ['Calle F', 'Avenida de los Presidentes (Calle G)'],
  municipality: 'Plaza de la Revolución',
};

let backend: FakeSupabase;

beforeEach(async () => {
  localStorage.clear();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([LINEA]));
  await backend.signIn(RIDER);
});

describe('web address search, cross-review round 1 (TG-105)', () => {
  it('R4: a venue whose address was a Plus code is selected with its corner, name and point', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: '4JG2+X45, La Habana, Cuba', place_name: 'Café Fortuna', latitude: 23.1386, longitude: -82.3982, matchedCategory: 'cafe', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
    await typeInto(getField('Buscar'), 'fortuna');

    await waitFor(() => getByText('Café Fortuna'), 8000);
    await waitFor(() => expect(screenText()).toContain('Línea e/ Calle F y Avenida de los Presidentes (Calle G)'), 8000);
    expect(screenText()).not.toContain('4JG2+X45');

    await press(getByText('Café Fortuna'));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    const picked = onSelect.mock.calls[0]![0];
    expect(picked.address).toContain('Línea e/ Calle F y Avenida de los Presidentes (Calle G)');
    expect(picked.place_name).toBe('Café Fortuna');
    expect(picked.latitude).toBe(23.1386);
    expect(picked.longitude).toBe(-82.3982);
  }, 20000);

  it('R1: a house is shown and selected the Cuban way, with the corner of its point', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: 'Calle Cuba #402, La Habana', place_name: 'Calle Cuba #402', latitude: 23.1382, longitude: -82.3509, matchedCategory: 'street_address', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
    await typeInto(getField('Buscar'), 'cuba 402');

    const label = 'Calle Cuba #402, Línea e/ Calle F y Avenida de los Presidentes (Calle G), Plaza de la Revolución, La Habana';
    await press(await waitFor(() => getByText(label), 8000));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ place_name: label, address: label, latitude: 23.1382, longitude: -82.3509 });
    // The provider's raw text is only for comparing rows: it is not kept.
    expect(localStorage.getItem('tricigo_recent_addresses')).not.toContain('received');
  }, 20000);
});

describe('web address search, stored places (TG-105, cross-review R2)', () => {
  it('a suggestion saved as a coordinate shows "Punto en el mapa" in the box and keeps its point', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, {
      onSelect,
      mapboxToken: '',
      placeholder: 'Buscar',
      predictions: [{ address: '21.50000, -78.90000', latitude: 21.5, longitude: -78.9 }],
    });
    getField('Buscar').focus();
    await flush();
    await waitFor(() => getByText('Punto en el mapa'));
    await press(getByText('Punto en el mapa'));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    const picked = onSelect.mock.calls[0]![0];
    expect(picked.place_name).toBe('Punto en el mapa');
    expect(picked.latitude).toBe(21.5);
    expect(picked.longitude).toBe(-78.9);
    expect((getField('Buscar') as HTMLInputElement).value).toBe('Punto en el mapa');
  });

  // Cross-review round 4: text the app keeps may be a label "name, address".
  it('a suggestion whose label starts with a venue number keeps it, shown and selected', async () => {
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, {
      onSelect,
      mapboxToken: '',
      placeholder: 'Buscar',
      predictions: [{ address: '212 Café, Obispo, La Habana, Cuba', latitude: 23.1395, longitude: -82.351 }],
    });
    getField('Buscar').focus();
    await flush();
    await waitFor(() => getByText('212 Café, Obispo, La Habana'));
    expect(screenText()).not.toContain('Calle Café');
    await press(getByText('212 Café, Obispo, La Habana'));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    const picked = onSelect.mock.calls[0]![0];
    expect(picked.address).toBe('212 Café, Obispo, La Habana');
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('Calle Café');
  });
});

// Cross-review round 5: a pick could lose its house number, its point or the
// only text the server can resolve.
describe('web address search, cross-review round 5 (TG-105)', () => {
  const google = (rows: Array<Record<string, unknown>>) =>
    backend.onFunction('search-places-google', () => json({ source: 'cache', data: rows.map((r) => ({ source: 'google', ...r })) }));
  const render = (props: Record<string, unknown> = {}) => {
    const onSelect = vi.fn();
    return renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets, ...props })
      .then((screen) => ({ onSelect, screen }));
  };

  it('a row that reads as a block keeps its own point: the text is not looked up again', async () => {
    backend.onPath('/rest/v1/rpc/find_intersection_point', () => json([{ latitude: 23.1, longitude: -82.4, address: 'Calle 23 e/ Calle L y Calle M' }]));
    const { onSelect } = await render({
      proximity: { latitude: 23.13, longitude: -82.39 },
      predictions: [{ address: 'Calle 23 No. 100 e/ L y M, Vedado', latitude: 23.1386, longitude: -82.3822 }],
    });
    getField('Buscar').focus();
    await flush();
    await press(await waitFor(() => getByText('Calle 23 No. 100 e/ L y M, Vedado')));
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ address: 'Calle 23 No. 100 e/ L y M, Vedado', latitude: 23.1386, longitude: -82.3822 });
    expect(backend.requests.some((r) => r.path.includes('find_intersection_point'))).toBe(false);
  }, 20000);

  it('a street is picked with the block it shows and its own point', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([{ main_street: 'Calle 23', cross_streets: ['Calle L', 'Calle M'], municipality: 'Plaza de la Revolución' }]));
    google([{ address: 'Calle 23, La Habana, Cuba', place_name: 'Calle 23', matchedCategory: 'route', latitude: 23.1386, longitude: -82.3822 }]);
    const { onSelect } = await render({ proximity: { latitude: 23.13, longitude: -82.39 } });
    await typeInto(getField('Buscar'), 'calle 23');
    const row = await waitFor(() => getByText('Calle 23 e/ Calle L y Calle M, Plaza de la Revolución, La Habana'), 8000);
    await press(row);
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({
      address: 'Calle 23 e/ Calle L y Calle M, Plaza de la Revolución, La Habana', latitude: 23.1386, longitude: -82.3822,
    });
  }, 20000);

  // TG-126 (F28/F63) supersedes the TG-105 expectation here: a fresh row whose
  // address was only a Plus code, alone or with a town, has no name of its own
  // and is no longer an option at all. A stored point keeps its own path above.
  it('a Google row that was only a Plus code, with or without a town, is not an option', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    for (const address of ['4JG2+X45, Baracoa, Cuba', '4JG2+X45, Cuba']) {
      google([{ address, place_name: '4JG2+X45', matchedCategory: 'plus_code', latitude: 20.35, longitude: -74.5 }]);
      const { onSelect, screen } = await render();
      await typeInto(getField('Buscar'), 'baracoa');
      await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
      expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
      expect(screenText()).not.toContain('Cerca de Baracoa');
      expect(screenText()).not.toContain('20.35');
      expect(onSelect).not.toHaveBeenCalled();
      expect(localStorage.getItem('tricigo_recent_addresses')).toBeNull();
      await screen.unmount();
    }
  }, 30000);
});

describe('web address search, cross-review round 6 (TG-105)', () => {
  const OBISPO = { main_street: 'Obispo', cross_streets: ['Cuba', 'San Ignacio'], municipality: 'La Habana Vieja' };
  const AT = { latitude: 23.1395, longitude: -82.351 };

  it('R3: the name and the address of a recent never disagree, and a venue keeps its name', async () => {
    const recents = [
      { category: 'street_address', place_name: '402 Cuba', address: '402 Cuba, La Habana, Cuba', latitude: 23.1382, longitude: -82.3509 },
      { category: 'cafe', place_name: '212 Cafe', address: 'Calle Obispo #55, La Habana, Cuba', ...AT },
      { category: 'restaurant', place_name: '1830', address: 'Malecón 1830, La Habana, Cuba', latitude: 23.132, longitude: -82.405 },
    ];
    for (const [i, name, address] of [
      [0, '402 Cuba, La Habana', '402 Cuba, La Habana'],
      [1, '212 Cafe', 'Calle Obispo #55, La Habana'],
      [2, '1830', 'Malecón 1830, La Habana'],
    ] as const) {
      localStorage.setItem('tricigo_recent_addresses', JSON.stringify([recents[i]]));
      const onSelect = vi.fn();
      const screen = await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
      getField('Buscar').focus();
      await flush();
      const row = await waitFor(() => getByText(name));
      expect(screenText()).toContain(address);
      expect(screenText()).not.toContain(', Cuba');
      await press(row);
      await flush();
      expect(onSelect.mock.calls[0]![0]).toMatchObject({ place_name: name, address });
      expect((getField('Buscar') as HTMLInputElement).value).toBe(name);
      await screen.unmount();
    }
  }, 30000);

  it('the list adds the block to a house and leaves venues alone, whatever their names look like', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([OBISPO]));
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [
        { address: 'Calle Obispo #55, La Habana', place_name: '212 Cafe', matchedCategory: 'cafe', source: 'google', ...AT },
        { address: 'Calle Obispo #57, La Habana', place_name: 'Calle Obispo #57', matchedCategory: 'street_address', source: 'google', latitude: 23.1426, longitude: -82.351 },
      ],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
    await typeInto(getField('Buscar'), 'obispo cafe');
    await waitFor(() => getByText('Calle Obispo #57, Obispo e/ Cuba y San Ignacio, La Habana Vieja, La Habana'), 8000);
    await press(getByText('212 Cafe'));
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ place_name: '212 Cafe', address: 'Calle Obispo #55, La Habana' });
  }, 20000);
});

// Cross-review of the reduced scope (R2): the list dropped the mark of our own
// places ("this address was a Plus code"), so they never got their street line.
describe('web address search, our own places with a Plus code (TG-105, R2)', () => {
  const place = (id: number, name: string, address: string, latitude: number) => ({
    id, name, display_name: name, category: 'cafe', tricigo_category: 'restaurant', address, latitude, longitude: -82.3982, distance_m: id * 10, confidence: 0.9,
  });
  const LINE = 'Línea e/ Calle F y Avenida de los Presidentes (Calle G), Plaza de la Revolución';

  it('the first row and one after the third get their line, with their own name and point', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([
      place(1, 'Kiosko Uno', '4JG2+X45, La Habana, Cuba', 23.1401),
      place(2, 'Kiosko Dos', 'Calle Obispo #55', 23.1422),
      place(3, 'Kiosko Tres', 'Calle Obispo #57', 23.1443),
      place(4, 'Kiosko Cuatro', 'Calle Obispo #59', 23.1464),
      place(5, 'Kiosko Cinco', '4JG2+X46, La Habana, Cuba', 23.1485),
    ]));
    for (const [name, latitude] of [['Kiosko Uno', 23.1401], ['Kiosko Cinco', 23.1485]] as const) {
      localStorage.clear();
      const onSelect = vi.fn();
      const screen = await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
      await typeInto(getField('Buscar'), 'kiosko');
      const rows = await waitFor(() => {
        const found = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');
        expect(found.length).toBeGreaterThanOrEqual(5);
        expect(found.filter((r) => r.includes(LINE))).toHaveLength(2);
        return found;
      }, 8000);
      expect(rows.findIndex((r) => r.includes('Kiosko Cinco'))).toBeGreaterThanOrEqual(3);
      expect(screenText()).not.toMatch(/4JG2\+X4/);
      await press(getByText(name));
      await flush();
      const picked = onSelect.mock.calls[0]![0];
      expect(picked).toMatchObject({ place_name: name, latitude, longitude: -82.3982 });
      expect(picked.address).toContain(LINE);
      await screen.unmount();
    }
  }, 30000);
});
