// ============================================================
// TG-105, cross-review round 1: the web search box (AddressAutocomplete)
// cleans Google's text like the app does.
//
// R4: a Google row whose address was a Plus code (the Edge Function's 30-day
// cache and older deploys still serve it raw) gets the Cuban street line of its
// own point, a corner included, and keeps its venue name and coordinates.
// R1: a street-address row is never named or committed as "402 Cuba".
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

// The corner of Línea and G, as street_intersections stores it: Avenida de
// los Presidentes has two carriageways, so it comes back twice.
const LINEA_Y_G = {
  main_street: 'Línea',
  cross_streets: ['Avenida de los Presidentes (Calle G)', 'Avenida de los Presidentes'],
  municipality: 'Plaza de la Revolución',
};

let backend: FakeSupabase;

beforeEach(async () => {
  localStorage.clear();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([LINEA_Y_G]));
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
    await waitFor(() => expect(screenText()).toContain('Línea y Avenida de los Presidentes (Calle G)'), 8000);
    expect(screenText()).not.toContain('4JG2+X45');

    await press(getByText('Café Fortuna'));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    const picked = onSelect.mock.calls[0]![0];
    expect(picked.address).toContain('Línea y Avenida de los Presidentes (Calle G)');
    expect(picked.place_name).toBe('Café Fortuna');
    expect(picked.latitude).toBe(23.1386);
    expect(picked.longitude).toBe(-82.3982);
  }, 20000);

  it('R1: the street address "402 Cuba" is shown and selected the Cuban way', async () => {
    backend.onFunction('search-places-google', () => json({
      source: 'cache',
      data: [{ address: '402 Cuba, La Habana, Cuba', place_name: '402 Cuba', latitude: 23.1382, longitude: -82.3509, matchedCategory: 'street_address', source: 'google' }],
    }));
    const onSelect = vi.fn();
    await renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets });
    await typeInto(getField('Buscar'), 'cuba 402');

    await waitFor(() => getByText('Calle Cuba #402'), 8000);
    expect(screenText()).not.toContain('402 Cuba');
    await press(getByText('Calle Cuba #402'));
    await flush();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onSelect.mock.calls)).not.toContain('402 Cuba');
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

// Cross-review round 5: rows went for being close, and a pick could lose its
// house number, its point or the only text the server can resolve.
describe('web address search, cross-review round 5 (TG-105)', () => {
  const google = (rows: Array<Record<string, unknown>>) =>
    backend.onFunction('search-places-google', () => json({ source: 'cache', data: rows.map((r) => ({ source: 'google', ...r })) }));
  const render = (props: Record<string, unknown> = {}) => {
    const onSelect = vi.fn();
    return renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', enrichAddress: enrichWithCrossStreets, ...props })
      .then((screen) => ({ onSelect, screen }));
  };

  it('two houses 11 m apart and the café beside them all show, and the house keeps its number and point', async () => {
    google([
      { address: '100 Calle 23, La Habana, Cuba', place_name: '100 Calle 23', matchedCategory: 'street_address', latitude: 23.13, longitude: -82.39 },
      { address: '110 Calle 23, La Habana, Cuba', place_name: '110 Calle 23', matchedCategory: 'street_address', latitude: 23.1301, longitude: -82.39 },
      { address: 'Calle 23 #104, La Habana, Cuba', place_name: 'Cafetería La Pelota', matchedCategory: 'cafe', latitude: 23.13005, longitude: -82.39 },
    ]);
    const { onSelect } = await render();
    await typeInto(getField('Buscar'), 'calle 23 100');
    await waitFor(() => getByText('Calle 23 #100'), 8000);
    getByText('Calle 23 #110');
    getByText('Cafetería La Pelota');
    await new Promise((r) => setTimeout(r, 300));
    await press(getByText('Calle 23 #110'));
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ address: 'Calle 23 #110, La Habana', place_name: 'Calle 23 #110', latitude: 23.1301, longitude: -82.39 });
  }, 20000);

  it('picking two houses 11 m apart keeps both in the recents', async () => {
    const { onSelect } = await render({
      predictions: [
        { address: 'Calle 23 #100, Vedado', latitude: 23.13, longitude: -82.39 },
        { address: 'Calle 23 #110, Vedado', latitude: 23.13005, longitude: -82.39 },
      ],
    });
    for (const address of ['Calle 23 #100, Vedado', 'Calle 23 #110, Vedado', 'Calle 23 #100, Vedado']) {
      getField('Buscar').focus();
      await typeInto(getField('Buscar'), '');
      await flush();
      const option = await waitFor(() => {
        getField('Buscar').blur();
        getField('Buscar').focus();
        const hit = [...document.querySelectorAll('li[role="option"]')].find((li) => li.textContent?.includes(address));
        expect(hit).toBeTruthy();
        return hit as HTMLElement;
      });
      await press(option);
    }
    expect(onSelect).toHaveBeenCalledTimes(3);
    const recents = JSON.parse(localStorage.getItem('tricigo_recent_addresses')!) as Array<{ address: string }>;
    expect(recents.map((r) => r.address)).toEqual(['Calle 23 #100, Vedado', 'Calle 23 #110, Vedado']);
  }, 20000);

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
    const row = await waitFor(() => getByText('Calle 23 e/ Calle L y Calle M, Plaza de la Revolución'), 8000);
    await press(row);
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({
      address: 'Calle 23 e/ Calle L y Calle M, Plaza de la Revolución', latitude: 23.1386, longitude: -82.3822,
    });
  }, 20000);

  it('a Google row without a street, with no street line, is picked as something the server resolves', async () => {
    backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', () => json([]));
    for (const [address, shown, sent] of [
      ['4JG2+X45, Baracoa, Cuba', 'Cerca de Baracoa', 'Cerca de Baracoa'],
      ['4JG2+X45, Cuba', 'Punto en el mapa', '20.35000, -74.50000'],
    ] as const) {
      google([{ address, place_name: '4JG2+X45', matchedCategory: 'plus_code', latitude: 20.35, longitude: -74.5 }]);
      const { onSelect, screen } = await render();
      await typeInto(getField('Buscar'), 'baracoa');
      await press(await waitFor(() => getByText(shown), 8000));
      await flush();
      expect(onSelect.mock.calls[0]![0]).toMatchObject({ address: sent, place_name: shown, latitude: 20.35, longitude: -74.5 });
      expect((getField('Buscar') as HTMLInputElement).value).toBe(shown);
      expect(screenText()).not.toContain('20.35');
      await screen.unmount();
    }
  }, 30000);
});
