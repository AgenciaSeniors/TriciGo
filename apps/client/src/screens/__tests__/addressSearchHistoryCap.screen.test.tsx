// TG-43: the final list includes history after the national search cap.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Location from 'expo-location';
import { getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { clearPoiCaches } from '@tricigo/utils';
import { AddressSearchInput } from '@/components/AddressSearchInput';

const { setFakeLocation } = Location as unknown as { setFakeLocation(latitude: number, longitude: number): void };
let backend: FakeSupabase;

beforeEach(async () => {
  setFakeLocation(-25.5, -54.5);
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/', () => json([]));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});

function recent(address: string, latitude: number, longitude: number) {
  return { address, latitude, longitude, timestamp: Date.now() };
}

// As in qaRound7, the provider row stands in for our highest-ranked local
// match after deduplication. The misplaced namesake is a separate result.
const localRows = ([
  ['Reparto Bahia', 'Habana del Este', 23.1425, -82.3104],
  ['Chef Bahía', 'Calle 129', 23.0388, -81.5349],
  ['Villa Bahía Real', 'Calle 196', 23.0481, -81.5756],
  ['BAHIA Rooftop', '402 Oficios', 23.1339, -82.3482],
  ['Hostal Morro_Bahia', 'Genios 57', 23.143, -82.3573],
  ['El Bahía', 'Peñas Altas', 23.0385, -81.538],
] as const).map(([name, address, latitude, longitude]) => ({ name, address, latitude, longitude, category: 'other' }));

describe('R6-01 in the passenger search list', () => {
  it.each([0, 1, 2, 3])('keeps the Havana result visible with %i matching recents', async (count) => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json(localRows));
    backend.onFunction('search-places-google', () => json({ source: 'cache', data: [
      { source: 'google', place_name: 'Reparto Bahía', address: 'Reparto Antonio Güiteras, La Habana', latitude: 23.1441, longitude: -82.3099, matchedCategory: 'sublocality' },
      { source: 'google', place_name: 'Reparto Bahia Habana del este', address: 'Calle 1, Camagüey', latitude: 21.5218, longitude: -77.7812, matchedCategory: 'apartment_building' },
    ] }));
    const recentAddresses = [
      recent('Reparto Bahía Norte', 22.9, -81.4),
      recent('Reparto Bahía Sur', 22.8, -81.3),
      recent('Reparto Bahía Oeste', 22.7, -81.2),
    ].slice(0, count);
    const onSelect = vi.fn();
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, recentAddresses });
    await typeInto(getField('Buscar dirección...'), 'reparto bahia');
    await waitFor(() => getByText('Chef Bahía'), 8000);
    const text = screenText();
    for (const row of recentAddresses.slice(0, 2)) expect(text).toContain(row.address);
    expect(text).not.toContain('Reparto Bahía Oeste');
    expect(text).toContain('Calle 1, Camagüey');
    expect(text).toContain('Reparto Antonio Güiteras');
    await press(getByText('Reparto Bahía'));
    expect(onSelect.mock.calls[0]?.[1]).toEqual({ latitude: 23.1441, longitude: -82.3099 });
    expect(onSelect.mock.calls[0]?.[2]).toMatchObject({ confirmPin: true, zoneLike: true });
  });
});

it('keeps the six-row limit with a local origin and matching history', async () => {
  setFakeLocation(23.1352, -82.3597);
  const data = Array.from({ length: 6 }, (_, index) => ({
    source: 'google', place_name: 'Café Test ' + index, address: 'Calle ' + index,
    latitude: 23.1352 + index * 0.005, longitude: -82.3597, matchedCategory: 'cafe',
  }));
  backend.onFunction('search-places-google', () => json({ source: 'cache', data }));
  const recentAddresses = [recent('Café Test Norte', 23.11, -82.35)];
  await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, recentAddresses });
  await typeInto(getField('Buscar dirección...'), 'cafe test');
  await waitFor(() => getByText('Café Test 0'), 8000);
  expect(screenText()).toContain('Café Test Norte');
  expect(screenText().match(/Café Test \d/g)).toHaveLength(5);
});

describe('R7-02 in the passenger search list', () => {
  it.each([
    ['Hotel Nacional de Cuba.', false],
    ['Hotel Nacional', true],
  ] as const)('compares a nearby recent named "%s" to the search result', async (name, keep) => {
    const place = { source: 'google', place_name: 'Hotel Nacional de Cuba', address: 'Calle 21 y O', latitude: 23.142, longitude: -82.38, matchedCategory: 'hotel' };
    backend.onFunction('search-places-google', () => json({ source: 'cache', data: [place] }));
    const onSelect = vi.fn();
    const recentAddresses = [recent(name + ', Calle O, Vedado', 23.1421, -82.38)];
    await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, recentAddresses });
    await typeInto(getField('Buscar dirección...'), 'hotel nacional');
    await waitFor(() => getByText(place.place_name), 8000);
    expect(screenText().includes('Calle O, Vedado')).toBe(keep);
    await press(getByText(place.place_name));
    expect(onSelect.mock.calls[0]?.[1]).toEqual({ latitude: place.latitude, longitude: place.longitude });
  });
});
