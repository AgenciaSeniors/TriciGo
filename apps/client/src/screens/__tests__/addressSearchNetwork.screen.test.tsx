// ============================================================
// TG-408: the passenger's address search with a slow or missing network.
//
// Every search service answers an empty list when it gets no answer, so the
// screen could not tell "there is no such place" from "we could not ask": without
// internet it said "No se encontraron resultados" and never showed the results
// it keeps from earlier searches. And an answer that arrived late, for words the
// rider had already changed, replaced the rows of the new ones.
// ============================================================
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { i18n } from '@tricigo/i18n';
import { setOnlineStatus } from '@tricigo/api';
import { clearPoiCaches } from '@tricigo/utils';
import { flush, getButton, getByText, getField, press, queryAllButtons, queryAllByText, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { AddressSearchInput } from '@/components/AddressSearchInput';
import { colors } from '@tricigo/theme';
import { clearGeocodeCache, setCachedResults } from '@/services/geocodeCache';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast, over, sameColour } from './colour';

const { setFakeLocation, setLocationPermission } = Location as unknown as {
  setFakeLocation(latitude: number, longitude: number): void;
  setLocationPermission(status: 'granted' | 'denied'): void;
};
// The street of the GPS point, at once: the real lookup asks four services in turn.
vi.mock('@tricigo/utils', async (original) => ({
  ...(await original<typeof import('@tricigo/utils')>()),
  reverseGeocode: vi.fn(async () => 'Calle del GPS, La Habana'),
}));

const rider = (key: string) => tr(key, { ns: 'rider' });
const FIELD = 'Buscar dirección...';
const RPC = '/rest/v1/rpc/';

let backend: FakeSupabase;
/** What the fake server does with a search: answer, wait or fail like a phone without internet. */
let connected: boolean;
let places: Record<string, string[]>;
let held: Record<string, Array<() => void>>;

const noInternet = () => { throw new TypeError('Network request failed'); };

function rows(names: string[] = []) {
  return names.map((name, i) => ({ name, address: `Calle ${i + 1}`, latitude: 23.13 + i * 0.01, longitude: -82.36, category: 'cafe' }));
}

beforeEach(async () => {
  setFakeLocation(23.1352, -82.3597);
  clearPoiCaches();
  await clearGeocodeCache();
  connected = true;
  places = {};
  held = {};
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => (connected ? emptyRestResponse(req) : noInternet()));
  backend.onPath(RPC, () => (connected ? json([]) : noInternet()));
  backend.onPath(`${RPC}search_pois_smart`, async (req) => {
    if (!connected) noInternet();
    const { query } = req.body as { query: string };
    if (held[query]) await new Promise<void>((resolve) => held[query]!.push(resolve));
    return json(rows(places[query]));
  });
  backend.onFunction('search-places-google', () => (connected ? json({ source: 'cache', data: [] }) : noInternet()));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111' });
});

const initialMode = themeStore.getState().mode;
afterEach(() => {
  setOnlineStatus(true);
  setThemeMode(initialMode);
});

async function openSearch(props: Partial<Parameters<typeof AddressSearchInput>[0]> = {}) {
  const onSelect = vi.fn();
  await renderScreen(AddressSearchInput, { onSelect, autoExpand: true, showFixedPlaces: false, ...props });
  return onSelect;
}

/** Types and waits until the search for those words has asked the server. */
async function search(query: string) {
  const asked = backend.requests.length;
  await typeInto(getField(FIELD), query);
  await waitFor(() => expect(backend.requests.slice(asked).some((r) => (r.body as { query?: string })?.query === query)).toBe(true), 4000);
  await flush();
}

const release = (query: string) => act(async () => { held[query]!.splice(0).forEach((go) => go()); });

describe('the first search after a quiet while (P33)', () => {
  const ours = () => backend.requests.filter((r) => /search_pois_smart|search_streets/.test(r.path));

  it('is asked as the person, who has 8 s and not the 3 s of the public key', async () => {
    places = { coppelia: ['Coppelia'] };
    await openSearch();
    await search('coppelia');
    await waitFor(() => getByText('Coppelia'), 4000);
    expect(ours().length).toBeGreaterThanOrEqual(2);
    // The token of the session and not the public key, which goes in its own header.
    for (const { headers } of ours()) expect(headers.authorization).toMatch(/^Bearer [\w-]+\.[\w-]+\./);
  });

  it('that not even that is enough for is not asked again on its own, and Reintentar brings it', async () => {
    let cut = true;
    backend.onPath(`${RPC}search_pois_smart`, () => (cut
      ? json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })
      : json(rows(['Coppelia']))));
    await openSearch();
    await search('coppelia');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(ours().filter((r) => r.path.includes('pois'))).toHaveLength(1);
    cut = false;
    await press(getButton('Reintentar'));
    await waitFor(() => getByText('Coppelia'), 4000);
  });
});

// TG-38: the assistant opens the search with the words of the passenger, and nobody touches anything.
describe('the words that are already in the box', () => {
  const asked = () => backend.requests.filter((r) => r.path.includes('search_pois_smart') && (r.body as { query: string }).query === 'Coppelia').length;
  /** Long enough for several searches of SEARCH_DEBOUNCE_MS, one after the other. */
  const quietWhile = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 1800)); });
  const failed = () => waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
  let down: boolean;
  beforeEach(() => {
    down = true;
    backend.onPath(`${RPC}search_pois_smart`, () => (down ? json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 }) : json(rows(['Coppelia']))));
  });
  /** The GPS answers when the test says so. */
  function slowPosition() {
    let arrive!: (latitude: number, longitude: number) => void;
    vi.mocked(Location.getLastKnownPositionAsync).mockImplementationOnce(() => new Promise((resolve) => {
      arrive = (latitude, longitude) => resolve({ coords: { latitude, longitude }, timestamp: Date.now() } as Location.LocationObject);
    }));
    return (latitude: number, longitude: number) => act(async () => arrive(latitude, longitude));
  }

  it('are asked once when the server fails, and again when the person asks', async () => {
    await openSearch({ initialQuery: 'Coppelia' });
    await failed();
    await quietWhile();
    expect(asked()).toBe(1);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(asked()).toBe(2), 4000);
    await quietWhile();
    expect(asked()).toBe(2);
    down = false;
    await press(getButton('Reintentar'));
    await waitFor(() => getByText('Coppelia'), 4000);
    await quietWhile();
    expect(asked()).toBe(3);
  });

  it('are asked once more when the connection comes back', async () => {
    setOnlineStatus(false);
    await openSearch({ initialQuery: 'Coppelia' });
    await failed();
    await quietWhile();
    expect(asked()).toBe(1);
    down = false;
    setOnlineStatus(true);
    // useOnlineStatus looks every 2 s.
    await waitFor(() => getByText('Coppelia'), 6000);
    await quietWhile();
    expect(asked()).toBe(2);
  });

  it('are asked once more near a position that arrives later', async () => {
    const arrive = slowPosition();
    await openSearch({ initialQuery: 'Coppelia' });
    await failed();
    expect(asked()).toBe(1);
    await arrive(20.0217, -75.8294);
    await waitFor(() => expect(asked()).toBe(2), 4000);
    await quietWhile();
    expect(asked()).toBe(2);
  });

  it('are not asked again for the position that was already known', async () => {
    await AsyncStorage.setItem('last_known_location', JSON.stringify({ latitude: 23.1352, longitude: -82.3597 }));
    const arrive = slowPosition();
    await openSearch({ initialQuery: 'Coppelia' });
    await failed();
    await arrive(23.1355, -82.3599);
    await quietWhile();
    expect(asked()).toBe(1);
  });

  it.each(['cafe uno', ''])('do not come back once the person writes "%s"', async (words) => {
    const arrive = slowPosition();
    await openSearch({ initialQuery: 'Coppelia' });
    await failed();
    await typeInto(getField(FIELD), words);
    await arrive(20.0217, -75.8294);
    await quietWhile();
    expect(asked()).toBe(1);
    expect((getField(FIELD) as HTMLInputElement).value).toBe(words);
  });
});

describe('the name of who found the place', () => {
  const GOOGLE = { place_name: 'Café Licencia', address: 'Calle 23 #1, La Habana', latitude: 23.14, longitude: -82.38, category: 'cafe', source: 'google' };
  const typed = (query: string) => typeInto(getField(FIELD), query);

  it('stays with a saved place of Google when the connection is lost', async () => {
    backend.onFunction('search-places-google', () => (connected ? json({ data: [GOOGLE] }) : noInternet()));
    await openSearch();
    await search('cafe licencia');
    await waitFor(() => getByText('Café Licencia'), 4000);
    expect(screenText()).toContain('Powered by Google');
    connected = false;
    clearPoiCaches();
    await typed('');
    expect(screenText()).not.toContain('Powered by Google');
    await typed('cafe licencia');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(getByText('Café Licencia')).toBeTruthy();
    expect(screenText()).toContain('Powered by Google');
  });

  it('is not said of a saved place that is ours', async () => {
    places = { 'cafe nuestro': ['Café Nuestro'] };
    await openSearch();
    await search('cafe nuestro');
    await waitFor(() => getByText('Café Nuestro'), 4000);
    connected = false;
    clearPoiCaches();
    await typed('');
    await typed('cafe nuestro');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(getByText('Café Nuestro')).toBeTruthy();
    expect(screenText()).not.toContain('Powered by');
  });

  it('is said of a place saved by an app that did not keep who found it', async () => {
    await setCachedResults('cafe viejo', [{ address: 'Calle 23 #1, La Habana', displayName: 'Café Viejo', latitude: 23.14, longitude: -82.38, category: 'cafe' }]);
    connected = false;
    await openSearch();
    await typed('cafe viejo');
    await waitFor(() => getByText('Café Viejo'), 4000);
    expect(screenText()).toContain('Powered by Google');
  });
});

// TG-510, on Android from El Capitolio: the neighbourhood was not in the list, and with matching recents it was still
// missing after the search kept a row for it: the history took that row. What both servers answered on 2027-01-01.
describe('a place written by its whole name, from Havana', () => {
  const GOOGLE = [
    { source: 'google', place_name: 'Reparto Bahía', address: 'Reparto Antonio Güiteras, La Habana', latitude: 23.1440833, longitude: -82.3099154, specificity: 0.95, matchedCategory: 'sublocality_level_1', category: 'sublocality_level_1' },
    { source: 'google', place_name: 'Reparto Bahia Habana del este', address: 'Cerca de Camagüey', latitude: 21.521757, longitude: -77.781167, specificity: 0.95, matchedCategory: 'establishment', category: 'establishment' },
  ];
  const OURS = ([
    ['Reparto Bahia', 23.1425, -82.3103], ['BAHIA Rooftop', 23.1339, -82.3482], ['Hostal Morro_Bahia', 23.143, -82.3573],
    ['Restaurante La Bahia', 23.144, -82.3579], ['Bahia', 23.1414, -82.3488], ['Policlínico del Bahía', 23.1477, -82.3052],
    ['Cafe Bahia', 23.121, -82.4178], ['Reparto Nuñez', 23.0888, -82.3151],
  ] as const).map(([name, latitude, longitude]) => ({ name, address: `${name}, La Habana`, latitude, longitude, category: 'other' }));
  const recents = ['Reparto Bahía Norte, Cienfuegos', 'Reparto Bahía Sur, Cienfuegos'].map((address, i) => ({
    address, latitude: 22.15 + i * 0.02, longitude: -80.45, timestamp: i,
  }));

  it.each([0, 1, 2])('stays in the list with %i matching recents', async (count) => {
    backend.onFunction('search-places-google', () => (connected ? json({ data: GOOGLE }) : noInternet()));
    backend.onPath(`${RPC}search_pois_smart`, () => (connected ? json(OURS) : noInternet()));
    await openSearch({ recentAddresses: recents.slice(0, count) });
    await search('reparto bahia');
    await waitFor(() => getByText('Hostal Morro_Bahia'), 4000);
    expect(queryAllByText('Reparto Bahía')).toHaveLength(1);
    for (const { address } of recents.slice(0, count)) expect(screenText()).toContain(address.split(',')[0]);

    // And in the rows saved from that search, without a connection.
    connected = false;
    clearPoiCaches();
    await typeInto(getField(FIELD), '');
    await typeInto(getField(FIELD), 'reparto bahia');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(queryAllByText('Reparto Bahía')).toHaveLength(1);
  });

  // The provider can call our place by another name: on the saved rows alone, nothing told that it was the one.
  it.each([0, 1, 2])('stays too when the provider names it otherwise, with %i matching recents', async (count) => {
    const hotel = { latitude: 23.1433, longitude: -82.3806 };
    const google = [{ source: 'google', place_name: 'Hotel Nacional', address: 'Calle 21 y O, Vedado, La Habana', ...hotel, specificity: 0.5, category: 'lodging' }];
    const near = ['Bar', 'Cabaret', 'Cafetería', 'Galería', 'Jardines', 'Piscina', 'Tienda', 'Taxi'].map((kind, i) => ({
      name: `${kind} del Hotel Nacional de Cuba`, address: `Calle ${i + 1}, La Habana`, latitude: 23.1352 + i * 0.002, longitude: -82.3597 + i * 0.002, category: 'other',
    }));
    backend.onFunction('search-places-google', () => (connected ? json({ data: google }) : noInternet()));
    backend.onPath(`${RPC}search_pois_smart`, () => (connected
      ? json([{ name: 'Hotel Nacional de Cuba', address: 'Vedado, La Habana', ...hotel, category: 'hotel' }, ...near]) : noInternet()));
    const others = ['Varadero', 'Holguín'].map((city, i) => ({
      address: `Hotel Nacional de Cuba ${city}`, latitude: 22.15 - i, longitude: -80.45 + i, timestamp: i,
    }));
    await openSearch({ recentAddresses: others.slice(0, count) });
    await search('hotel nacional de cuba');
    await waitFor(() => getByText(near[0]!.name), 4000);
    expect(queryAllByText('Hotel Nacional')).toHaveLength(1);

    connected = false;
    clearPoiCaches();
    await typeInto(getField(FIELD), '');
    await typeInto(getField(FIELD), 'hotel nacional de cuba');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(queryAllByText('Hotel Nacional')).toHaveLength(1);
  });

  it('in the rows an older version saved, without the mark, it is told by its name', async () => {
    const saved = ['Bahia', 'BAHIA Rooftop', 'Cafe Bahia', 'Bar Bahia', 'Hostal Bahia', 'Reparto Bahia'].map((displayName, i) => ({
      displayName, address: `Calle ${i + 1}, La Habana`, latitude: 23.136 + i * 0.003, longitude: -82.36 + i * 0.003, provider: 'supabase' as const,
    }));
    await setCachedResults('reparto bahia', saved, { latitude: 23.1352, longitude: -82.3597 });
    connected = false;
    await openSearch({ recentAddresses: recents });
    await typeInto(getField(FIELD), 'reparto bahia');
    await waitFor(() => expect(screenText()).toMatch(/No pudimos buscar/), 4000);
    expect(queryAllByText('Reparto Bahia')).toHaveLength(1);
  });
});

describe('an answer that arrives late', () => {
  it('never replaces the rows of the words now in the box', async () => {
    places = { 'cafe uno': ['Café Uno Viejo'], 'cafe dos': ['Café Dos'] };
    held['cafe uno'] = [];
    await openSearch();
    await search('cafe uno');
    await search('cafe dos');
    await waitFor(() => getByText('Café Dos'), 4000);
    await release('cafe uno');
    await flush();
    expect(getByText('Café Dos')).toBeTruthy();
    expect(queryAllByText('Café Uno Viejo')).toHaveLength(0);
  });

  it('that failed does not say the current search has no connection', async () => {
    places = { 'cafe dos': ['Café Dos'] };
    let fail!: () => void;
    backend.onPath(`${RPC}search_pois_smart`, async (req) => {
      const { query } = req.body as { query: string };
      if (query !== 'cafe uno') return json(rows(places[query]));
      await new Promise<void>((resolve) => { fail = resolve; });
      return noInternet();
    });
    backend.onPath(`${RPC}search_streets`, (req) => ((req.body as { query: string }).query === 'cafe uno' ? noInternet() : json([])));
    backend.onFunction('search-places-google', (req) => ((req.body as { query: string }).query === 'cafe uno' ? noInternet() : json({ data: [] })));
    await openSearch();
    await search('cafe uno');
    await search('cafe dos');
    await waitFor(() => getByText('Café Dos'), 4000);
    await act(async () => fail());
    await flush();
    expect(getByText('Café Dos')).toBeTruthy();
    expect(screenText()).not.toMatch(/No pudimos buscar/);
  });

  it('for the same words typed twice does not speak for the search under way', async () => {
    const waiting: Array<(answer: 'fail' | string[]) => void> = [];
    backend.onPath(`${RPC}search_pois_smart`, async () => {
      const answer = await new Promise<'fail' | string[]>((resolve) => { waiting.push(resolve); });
      return answer === 'fail' ? noInternet() : json(rows(answer));
    });
    await openSearch();
    await search('cafe uno');
    // One letter less and back, before the first search answers.
    await typeInto(getField(FIELD), 'cafe un');
    await search('cafe uno');
    expect(waiting).toHaveLength(2);
    await act(async () => waiting[0]!('fail'));
    await flush();
    expect(screenText()).not.toMatch(/No pudimos buscar/);
    await act(async () => waiting[1]!(['Café Uno']));
    await waitFor(() => getByText('Café Uno'), 4000);
    expect(screenText()).not.toMatch(/No pudimos buscar/);
  });

  it('after the box was cleared leaves the panel as it was', async () => {
    held['cafe uno'] = [];
    places = { 'cafe uno': ['Café Uno Viejo'] };
    await openSearch();
    await search('cafe uno');
    // The field shows a spinner while it searches, so clear it by hand.
    await typeInto(getField(FIELD), '');
    connected = false;
    await release('cafe uno');
    await flush();
    expect(screenText()).not.toMatch(/No pudimos buscar|Café Uno Viejo/);
    expect(getByText(rider('ride.search_categories'))).toBeTruthy();
  });
});

describe('"Usar mi ubicación" that answers late', () => {
  let locate!: () => void;
  const slowFix = () => vi.mocked(Location.getCurrentPositionAsync).mockImplementationOnce(() => new Promise((resolve) => {
    locate = () => resolve({ coords: { latitude: 23.1, longitude: -82.4 }, timestamp: Date.now() } as Location.LocationObject);
  }));
  // The mount also asks for a fix when there is no last known one; here there is.
  const myLocation = () => getByText(rider('ride.use_my_location'));

  it('does not replace the place the rider picked meanwhile', async () => {
    const home = { address: 'Calle 23 #100, La Habana', latitude: 23.14, longitude: -82.38, timestamp: Date.now() };
    const onSelect = await openSearch({ showUseMyLocation: true, recentAddresses: [home] });
    await flush();
    slowFix();
    await press(myLocation());
    await press(getByText(home.address));
    await act(async () => locate());
    await flush();
    expect(onSelect.mock.calls.map((call) => call[1])).toEqual([{ latitude: home.latitude, longitude: home.longitude }]);
  });

  it('does not close the search of someone who started typing, and can be asked again', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    const onSelect = await openSearch({ showUseMyLocation: true });
    await flush();
    slowFix();
    await press(myLocation());
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    await act(async () => locate());
    await flush();
    expect(onSelect).not.toHaveBeenCalled();
    expect(getByText('Café Uno')).toBeTruthy();
    await press(getButton(rider('ride.clear_search_a11y')));
    await press(myLocation());
    expect(onSelect.mock.calls).toEqual([['Calle del GPS, La Habana', { latitude: 23.1352, longitude: -82.3597 }, { fromGps: true }]]);
  });

  it('says so when the phone does not give the location', async () => {
    const onSelect = await openSearch({ showUseMyLocation: true });
    setLocationPermission('denied');
    await press(myLocation());
    expect(getByText(rider('home.geocode_error'))).toBeTruthy();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('without internet', () => {
  it('shows what an earlier search found, says so and searches again on request', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    clearPoiCaches();
    connected = false;
    await typeInto(getField(FIELD), '');
    await search('cafe uno');
    await waitFor(() => getByText(rider('home.offline_results')), 4000);
    expect(getByText('Café Uno')).toBeTruthy();
    expect(queryAllByText(rider('home.no_address_results'))).toHaveLength(0);

    connected = true;
    places = { 'cafe uno': ['Café Uno Reabierto'] };
    await press(getButton(tr('retry')));
    await waitFor(() => getByText('Café Uno Reabierto'), 4000);
    expect(queryAllByText(rider('home.offline_results'))).toHaveLength(0);
    expect(queryAllButtons(tr('retry'))).toHaveLength(0);
  });

  // The emulator (P13): the places of the last 24 h stay in memory, so a repeated
  // search had rows and never said that nobody had answered it.
  it('says so when the rows of a repeated search come from memory', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    expect(queryAllByText(rider('home.offline_results'))).toHaveLength(0);

    connected = false;
    const failed = () => backend.requests.filter((r) => r.path === `${RPC}search_streets`).length;
    const before = failed();
    await typeInto(getField(FIELD), '');
    await typeInto(getField(FIELD), 'cafe uno');
    await waitFor(() => expect(failed()).toBeGreaterThan(before), 4000);
    await waitFor(() => getByText(rider('home.offline_results')), 4000);
    expect(getByText('Café Uno')).toBeTruthy();

    // With the network back, the same words are a new answer again.
    connected = true;
    await press(getButton(tr('retry')));
    await waitFor(() => expect(queryAllByText(rider('home.offline_results'))).toHaveLength(0), 4000);
    expect(getByText('Café Uno')).toBeTruthy();
  });

  it('shows the rows in memory when the phone lost the saved ones', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    await clearGeocodeCache();
    connected = false;
    await typeInto(getField(FIELD), '');
    await typeInto(getField(FIELD), 'cafe uno');
    await waitFor(() => getByText(rider('home.offline_results')), 4000);
    expect(getByText('Café Uno')).toBeTruthy();
  });

  it('does not call saved a search that one source answered now', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    backend.onFunction('search-places-google', () => noInternet());
    const streets = () => backend.requests.filter((r) => r.path === `${RPC}search_streets`).length;
    const before = streets();
    await typeInto(getField(FIELD), '');
    await typeInto(getField(FIELD), 'cafe uno');
    await waitFor(() => expect(streets()).toBeGreaterThan(before), 4000);
    await waitFor(() => getByText('Café Uno'), 4000);
    await flush();
    expect(screenText()).not.toMatch(/No pudimos buscar/);
  });

  it.each(['es', 'en', 'pt'])('with nothing saved says it could not search in %s, never that the place does not exist', async (language) => {
    await i18n.changeLanguage(language);
    connected = false;
    const text = (key: string, ns = 'rider') => String(i18n.t(key, { ns }));
    await openSearch({ placeholder: FIELD });
    await search('cafe uno');
    await waitFor(() => getByText(text('home.search_failed')), 4000);
    expect(screenText()).not.toContain(text('home.no_address_results'));
    connected = true;
    places = { 'cafe uno': ['Café Uno'] };
    await press(getButton(text('retry', 'common')));
    await waitFor(() => getByText('Café Uno'), 4000);
    expect(screenText()).not.toContain(text('home.search_failed'));
  });

  it('searches again on its own when the connection comes back', async () => {
    connected = false;
    setOnlineStatus(false);
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText(rider('home.search_failed')), 4000);
    connected = true;
    places = { 'cafe uno': ['Café Uno'] };
    setOnlineStatus(true);
    // useOnlineStatus looks every 2 s.
    await waitFor(() => getByText('Café Uno'), 6000);
  });

  it.each(['light', 'dark'] as const)('uses the brand notice in the %s theme, with a full size button', async (mode) => {
    setThemeMode(mode);
    connected = false;
    await openSearch();
    await search('cafe uno');
    const text = await waitFor(() => getByText(rider('home.search_failed')), 4000);
    const notice = getComputedStyle(document.querySelector('[data-testid="connection-notice"]')!);
    expect(sameColour(notice.backgroundColor, colors.brand.black)).toBe(true);
    expect(sameColour(notice.borderLeftColor, colors.brand.orange)).toBe(true);
    const retry = getButton(tr('retry'));
    for (const label of [text, getByText(tr('retry'))]) {
      const ink = getComputedStyle(label).color;
      expect(contrast(over(ink, notice.backgroundColor), notice.backgroundColor)).toBeGreaterThanOrEqual(4.5);
    }
    expect(parseFloat(getComputedStyle(retry).minHeight)).toBeGreaterThanOrEqual(44);
    expect(parseFloat(getComputedStyle(retry).minWidth)).toBeGreaterThanOrEqual(44);
    expect(document.querySelector('[data-testid="connection-notice"]')!.getAttribute('aria-live')).toBe('polite');
  });

  it('still says there are no results when the server answered with none', async () => {
    await openSearch();
    await search('cafe inexistente');
    await waitFor(() => getByText(rider('home.no_address_results')), 4000);
    expect(screenText()).not.toMatch(/No pudimos buscar/);
  });
});

// The emulator (P14): "¿Quisiste decir Capitolio?" for someone who wrote "capitolio".
describe('a well-known place without results', () => {
  const question = () => screenText().includes(rider('home.did_you_mean'));

  it.each([['capitolio', 'Capitolio'], ['CAPITOLIO', 'Capitolio'], ['malecon', 'Malecón'], ['plaza de la  revolucion', 'Plaza de la Revolución']])(
    'offers "%s" as the place it is, without asking', async (written, name) => {
      const onSelect = await openSearch();
      connected = false;
      await search(written);
      await waitFor(() => getByText(rider('home.search_failed')), 4000);
      expect(question()).toBe(false);
      await press(getByText(name));
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0]![0]).toContain(name);
    },
  );

  it('still asks when the words are only close to the name', async () => {
    const onSelect = await openSearch();
    connected = false;
    await search('capitolo');
    await waitFor(() => getByText(rider('home.search_failed')), 4000);
    expect(question()).toBe(true);
    await press(getByText('Capitolio'));
    expect(onSelect.mock.calls[0]![0]).toContain('Capitolio');
  });
});

describe('the rows', () => {
  it('come back when the rider types again after a pick', async () => {
    places = { 'cafe uno': ['Café Uno'], 'cafe dos': ['Café Dos'] };
    await openSearch();
    await search('cafe uno');
    await press(await waitFor(() => getByText('Café Uno'), 4000));
    await search('cafe dos');
    await waitFor(() => getByText('Café Dos'), 4000);
  });

  it('commit one place for two quick taps', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    const onSelect = await openSearch();
    await search('cafe uno');
    const row = await waitFor(() => getByText('Café Uno'), 4000);
    await act(async () => { row.click(); row.click(); });
    await flush();
    expect(onSelect.mock.calls.filter((call) => call[2] !== undefined)).toHaveLength(1);
  });

  it('are buttons with the name of the place', async () => {
    places = { 'cafe uno': ['Café Uno'] };
    await openSearch();
    await search('cafe uno');
    await waitFor(() => getByText('Café Uno'), 4000);
    expect(queryAllButtons(/^Café Uno, Calle 1/)).toHaveLength(1);
  });

  it('keep one row per street completion when the list changes', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const crossStreets = (names: string[]) => json(names.map((cross_street) => ({ cross_street })));
    backend.onPath(`${RPC}suggest_cross_streets`, (req) => crossStreets(
      (req.body as { p_main: string }).p_main === 'Infanta' ? ['San Lázaro', 'Neptuno', 'San Rafael'] : ['Calle L', 'Calle M'],
    ));
    await openSearch();
    await typeInto(getField(FIELD), 'Infanta e/ ');
    await waitFor(() => getByText('Infanta e/ Neptuno'), 4000);
    await typeInto(getField(FIELD), 'Línea e/ ');
    await waitFor(() => getByText('Línea e/ Calle L'), 4000);
    const shown = queryAllByText(/ e\/ /).map((row) => row.textContent);
    expect(shown).toEqual(['Línea e/ Calle L', 'Línea e/ Calle M']);
    expect(errors.mock.calls.filter(([message]) => String(message).includes('same key'))).toHaveLength(0);
    errors.mockRestore();
  });
});
