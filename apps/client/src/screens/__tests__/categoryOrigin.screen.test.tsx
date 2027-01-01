// TG-33. The seven-day search cache can have been filled in another city.
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { clearPoiCaches, searchPoisSupabase } from '@tricigo/utils';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { clearGeocodeCache, getCachedResults, setCachedResults } from '@/services/geocodeCache';

const { setFakeLocation } = Location as unknown as {
  setFakeLocation(latitude: number, longitude: number): void;
};
const matanzas = { latitude: 23.045, longitude: -81.575 };
const havana = { latitude: 23.1352, longitude: -82.3597 };
const hotel = (displayName: string, point = matanzas) => ({
  displayName, address: 'Calle de prueba', ...point, tricigoCategory: 'hotel',
});
const capital = hotel('Hotel Capital', havana);
const bay = hotel('Hotel Bahía');
const noInternet = () => { throw new TypeError('Network request failed'); };
const saved = tr('home.offline_results', { ns: 'rider' });
const nothingSaved = tr('home.search_failed', { ns: 'rider' });
const searching = tr('home.searching_more', { ns: 'rider' });
let backend: FakeSupabase;
let connected: boolean;
let served: ReturnType<typeof hotel>;

beforeEach(async () => {
  clearPoiCaches();
  await clearGeocodeCache();
  await AsyncStorage.removeItem('last_known_location');
  setFakeLocation(matanzas.latitude, matanzas.longitude);
  connected = false;
  served = hotel('Hotel Nuevo');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => connected ? emptyRestResponse(req) : noInternet());
  backend.onPath('/rest/v1/rpc/', () => connected ? json([]) : noInternet());
  backend.onPath('/rest/v1/rpc/search_pois_smart', () => connected ? json([
    { latitude: served.latitude, longitude: served.longitude, name: served.displayName, address: 'Calle Dos', category: 'hotel', tricigo_category: 'hotel' },
  ]) : noInternet());
  backend.onFunction('search-places-google', () => connected ? json({ source: 'live', data: [] }) : noInternet());
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});

async function search(words?: string) {
  await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, savedLocations: [], recentAddresses: [] });
  if (words) await typeInto(getField('Buscar dirección...'), words);
  else await press(getButton(tr('ride.cat_hotels', { ns: 'rider' })));
  await waitFor(() => expect(screenText()).toContain('No pudimos buscar'), 8000);
}

it('shows only nearby cached hotels, nearest first, without changing the saved list', async () => {
  const rows = [
    capital, hotel('Hotel Río', { ...matanzas, latitude: 22.822 }), bay,
    hotel('Hotel Lejano', { ...matanzas, latitude: 22.818 }),
    hotel('Hotel Inválido', { ...matanzas, longitude: NaN }),
    { ...bay, displayName: 'Cafetería', tricigoCategory: 'cafe' },
  ];
  await setCachedResults('hotel', rows);
  await search();
  expect(screenText()).not.toMatch(/Hotel Capital|Hotel Lejano|Hotel Inválido|Cafetería/);
  expect(screenText()).toMatch(/Hotel Bahía.*Hotel Río/s);
  expect(screenText()).toContain('Powered by Google');
  expect((await getCachedResults('hotel'))?.results).toEqual(rows);
});

it('reports a failed search if all saved hotels are distant and retries normally', async () => {
  await setCachedResults('hotel', [capital]);
  await search('hotel');
  expect(screenText()).toContain('Revisa tu conexión');
  expect(screenText()).not.toMatch(/Hotel Capital|Powered by|No se encontraron/);
  connected = true;
  await press(getButton('Reintentar'));
  await waitFor(() => getByText('Hotel Nuevo'), 8000);
  expect(screenText()).not.toMatch(/Hotel Capital|No pudimos buscar/);
});

it('switches cities when GPS arrives after the cached list without asking the server again', async () => {
  await AsyncStorage.setItem('last_known_location', JSON.stringify(havana));
  let release!: () => void;
  vi.mocked(Location.getLastKnownPositionAsync).mockImplementationOnce(() => new Promise((resolve) => {
    release = () => resolve({ coords: matanzas, timestamp: Date.now() } as Location.LocationObject);
  }));
  await setCachedResults('hotel', [capital, bay]);
  await search();
  expect(getByText('Hotel Capital')).toBeTruthy();
  expect(screenText()).not.toContain('Hotel Bahía');
  const calls = backend.requests.length;
  await act(async () => release());
  await waitFor(() => getByText('Hotel Bahía'));
  expect(screenText()).not.toContain('Hotel Capital');
  expect(backend.requests.length).toBe(calls);
});

it('keeps a distant place requested by name', async () => {
  await setCachedResults('hotel capital', [capital]);
  await search('hotel capital');
  expect(getByText('Hotel Capital')).toBeTruthy();
});

it('keeps nationwide results when the phone has no origin in Cuba', async () => {
  setFakeLocation(40.417, -3.704);
  await setCachedResults('hotel', [capital, bay]);
  await search();
  expect(getByText('Hotel Capital')).toBeTruthy();
  expect(getByText('Hotel Bahía')).toBeTruthy();
});

it('uses a nearby result still in memory when all disk rows belong to another city', async () => {
  connected = true;
  expect(await searchPoisSupabase('hotel', matanzas, 6)).toHaveLength(1);
  await setCachedResults('hotel', [capital]);
  connected = false;
  await search();
  expect(getByText('Hotel Nuevo')).toBeTruthy();
  expect(screenText()).not.toMatch(/Hotel Capital|Powered by/);
});

// The nearest hospital of a rural area can be farther than the 25 km of the cut.
it.each([
  ['saved on the phone', clearPoiCaches],
  ['still in memory', clearGeocodeCache],
  ['in memory, with the hotels of another city on the phone', async () => {
    await clearGeocodeCache();
    await setCachedResults('hotel', [capital], havana);
  }],
])('keeps the only hotel, 30 km away, that the search with a connection listed from here: %s', async (_where, forgetTheOther) => {
  served = hotel('Hotel Treinta', { ...matanzas, latitude: 22.775 });
  connected = true;
  await renderScreen(AddressSearchInput, { onSelect: vi.fn(), autoExpand: true, savedLocations: [], recentAddresses: [] });
  await typeInto(getField('Buscar dirección...'), 'hotel');
  await waitFor(() => expect(screenText()).toMatch(/Hotel Treinta.*30\.0 km/s), 8000);
  expect(screenText()).not.toContain('No pudimos buscar');
  await forgetTheOther();
  connected = false;
  await typeInto(getField('Buscar dirección...'), '');
  await typeInto(getField('Buscar dirección...'), 'hotel');
  await waitFor(() => expect(screenText()).toContain('No pudimos buscar'), 8000);
  expect(screenText()).toContain(saved);
  expect(screenText()).toMatch(/Hotel Treinta.*30\.0 km/s);
  expect(screenText()).not.toContain('Hotel Capital');
});

it.each([
  ['20 km from where it was asked', { ...matanzas, latitude: 23.225 }, true],
  ['30 km from where it was asked', { ...matanzas, latitude: 23.315 }, false],
])('cuts a distant saved hotel only when the rider left that area: %s', async (_where, askedFrom, stays) => {
  await setCachedResults('hotel', [hotel('Hotel Treinta', { ...matanzas, latitude: 22.775 })], askedFrom);
  await search();
  expect(screenText().includes('Hotel Treinta')).toBe(stays);
  expect(screenText()).toContain(stays ? saved : nothingSaved);
});

it('keeps the list and its notice while the rider goes on typing in the same category', async () => {
  await setCachedResults('hotel', [capital, bay]);
  await search('hotel');
  for (const words of ['hotele', 'hoteles']) {
    await typeInto(getField('Buscar dirección...'), words);
    expect(screenText()).toContain(searching);
    expect(getByText('Hotel Bahía')).toBeTruthy();
    expect(screenText()).toContain(saved);
    expect(screenText()).not.toContain('Hotel Capital');
  }
  // Nothing was saved for "hoteles": what was saved for "hotel" still answers it.
  await waitFor(() => expect(screenText()).not.toContain(searching), 8000);
  expect(getByText('Hotel Bahía')).toBeTruthy();
  expect(screenText()).toContain(saved);
});

it('does not offer the hotels for another category', async () => {
  await setCachedResults('hotel', [bay]);
  await search('hotel');
  await typeInto(getField('Buscar dirección...'), 'farmacia');
  const spinner = () => getField('Buscar dirección...').parentElement!.querySelector('[role="progressbar"]');
  expect(spinner()).not.toBeNull();
  expect(screenText()).not.toContain('Hotel Bahía');
  expect(screenText()).toContain(nothingSaved);
  await waitFor(() => expect(spinner()).toBeNull(), 8000);
  expect(screenText()).not.toContain('Hotel Bahía');
  expect(screenText()).toContain(nothingSaved);
});

it('hides a distant place found by its name as soon as the words are a category', async () => {
  // Saved from here: it was listed for its name, not for being near.
  await setCachedResults('hotel capital', [capital, bay], matanzas);
  await search('hotel capital');
  expect(getByText('Hotel Capital')).toBeTruthy();
  await typeInto(getField('Buscar dirección...'), 'hotel');
  expect(screenText()).toContain(searching);
  expect(screenText()).not.toContain('Hotel Capital');
  expect(getByText('Hotel Bahía')).toBeTruthy();
});
