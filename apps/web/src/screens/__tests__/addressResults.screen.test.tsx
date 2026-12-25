// ============================================================
// TG-126 step 2: the web search box merges every eligible candidate before
// capping it (F28, F29, F36, F63).
//
// The pure adapter (lib/addressResults) is tested directly for the plan
// review's reservation R1: the shared dedupe takes distinct neighbours (two
// houses of one street, two businesses on one corner) for one place, so the
// web adapter keeps them apart before applying it. The component is tested
// through the fake backend over HTTP: search_pois_smart, search_streets,
// find_intersection_point, the Google Edge Function and a local Nominatim
// double. Nothing leaves the machine.
// ============================================================

import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { getSupabaseClient } from '@tricigo/api';
import { clearPoiCaches, dedupeSearchResults, searchResultCap } from '@tricigo/utils';
import { AddressAutocomplete } from '@/components/AddressAutocomplete';
import {
  areDistinctNeighbours,
  dedupeKeepingNeighbours,
  fromNominatim,
  isEligibleFreshRow,
  isNearbyOrNamed,
  mergeAddressResults,
  type AddressResult,
} from '@/lib/addressResults';

const HAVANA = { latitude: 23.1136, longitude: -82.3666 };
const HOTEL = { latitude: 23.1437, longitude: -82.3816 };
const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };

const row = (r: Partial<AddressResult> & { place_name: string; latitude: number; longitude: number }): AddressResult => ({
  address: r.address ?? r.place_name,
  ...r,
});

describe('R1: distinct neighbours survive the shared dedupe', () => {
  const house55 = row({ place_name: 'Calle Obispo #55', address: 'Calle Obispo #55, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1395, longitude: -82.351 });
  const house57 = row({ place_name: 'Calle Obispo #57', address: 'Calle Obispo #57, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1396, longitude: -82.3512 });
  const cafe = row({ place_name: 'Cafetería La Esquina', address: 'Calle 23, La Habana', source: 'google', matchedCategory: 'cafe', latitude: 23.1386, longitude: -82.3982 });
  const bar = row({ place_name: 'Bar La Esquina', address: 'Calle 23, La Habana', source: 'supabase', tricigoCategory: 'bar', latitude: 23.1387, longitude: -82.3983 });

  it('the shared dedupe alone merges each pair (the reservation)', () => {
    expect(dedupeSearchResults([house55], [house57])).toHaveLength(0);
    expect(dedupeSearchResults([cafe], [bar])).toHaveLength(0);
  });

  it('two house numbers of one street stay apart', () => {
    expect(areDistinctNeighbours(house55, house57)).toBe(true);
    expect(dedupeKeepingNeighbours([house55], [house57])).toEqual([house57]);
  });

  it('two establishments on one corner stay apart', () => {
    expect(areDistinctNeighbours(cafe, bar)).toBe(true);
    expect(dedupeKeepingNeighbours([cafe], [bar])).toEqual([bar]);
  });

  it('the same place told by two sources is still one', () => {
    const google = row({ place_name: 'Hotel Nacional de Cuba', address: 'Calle O, La Habana', source: 'google', matchedCategory: 'lodging', ...HOTEL });
    const ours = row({ place_name: 'Hotel Nacional', address: 'Calle O, Vedado', source: 'supabase', tricigoCategory: 'hotel', latitude: 23.1438, longitude: -82.3817 });
    expect(areDistinctNeighbours(google, ours)).toBe(false);
    expect(dedupeKeepingNeighbours([google], [ours])).toEqual([]);
    const sameHouse = row({ ...house55, source: 'supabase', matchedCategory: undefined });
    expect(dedupeKeepingNeighbours([house55], [sameHouse])).toEqual([]);
  });

  it('the merge keeps both houses and both businesses in the list', () => {
    const merged = mergeAddressResults({ query: 'la esquina', origin: HAVANA, searchBox: [house55, cafe], pois: [bar], streets: [], nominatim: [], });
    expect(merged.map((r) => r.place_name)).toEqual(expect.arrayContaining(['Cafetería La Esquina', 'Bar La Esquina']));
    const houses = mergeAddressResults({ query: 'obispo', origin: HAVANA, searchBox: [house55, house57], pois: [], streets: [], nominatim: [] });
    expect(houses.map((r) => r.place_name)).toEqual(expect.arrayContaining(['Calle Obispo #55', 'Calle Obispo #57']));
  });
});

describe('merge rules (pure)', () => {
  it('a code-only row without a real name is not eligible; a named venue with a code is', () => {
    expect(isEligibleFreshRow(row({ place_name: '4JVC+8MH', address: '4JVC+8MH, La Habana, Cuba', source: 'google', latitude: 23.08, longitude: -82.33 }))).toBe(false);
    expect(isEligibleFreshRow(row({ place_name: '4JVC+8MH La Habana', address: '4JVC+8MH, La Habana', source: 'google', latitude: 23.08, longitude: -82.33 }))).toBe(false);
    expect(isEligibleFreshRow(row({ place_name: 'Cerca de La Habana', address: 'Cerca de La Habana', addressNeedsStreet: true, received: { place_name: '4JVC+8MH', address: '4JVC+8MH, La Habana, Cuba' }, source: 'google', latitude: 23.08, longitude: -82.33 }))).toBe(false);
    expect(isEligibleFreshRow(row({ place_name: 'Café Fortuna', address: '4JG2+X45, La Habana, Cuba', source: 'google', latitude: 23.1386, longitude: -82.3982 }))).toBe(true);
    expect(isEligibleFreshRow(row({ place_name: 'Nada', latitude: NaN, longitude: -82 }))).toBe(false);
  });

  it('nearby is the first proximity bucket (25 km inclusive), unless the query names the locality', () => {
    // 1 degree of latitude is about 111.2 km: 0.2248 deg is just under 25 km.
    const inside = row({ place_name: 'Calle Zzxqv', latitude: HAVANA.latitude + 0.2245, longitude: HAVANA.longitude });
    const outside = row({ place_name: 'Calle Zzxqv', latitude: HAVANA.latitude + 0.2255, longitude: HAVANA.longitude });
    expect(isNearbyOrNamed(inside, HAVANA, 'zzxqv')).toBe(true);
    expect(isNearbyOrNamed(outside, HAVANA, 'zzxqv')).toBe(false);
    expect(isNearbyOrNamed(outside, null, 'zzxqv')).toBe(true);
    const matanzas = row({ place_name: 'Parque de la Libertad', address: 'Parque de la Libertad, Matanzas', latitude: 23.0511, longitude: -81.5775 });
    expect(isNearbyOrNamed(matanzas, HAVANA, 'parque de la libertad')).toBe(false);
    expect(isNearbyOrNamed(matanzas, HAVANA, 'Parque de la Libertad, Matanzas')).toBe(true);
  });

  it('the venue named like the query is first even against a more specific code and more rows than the cap', () => {
    const rows = [
      row({ place_name: '4JVC+8MH', address: '4JVC+8MH, La Habana, Cuba', source: 'google', specificity: 1, latitude: 23.1436, longitude: -82.3815 }),
      row({ place_name: 'Hotel Nacionalito', address: 'Calle 21, La Habana', source: 'google', matchedCategory: 'lodging', specificity: 1, latitude: 23.144, longitude: -82.382 }),
      ...Array.from({ length: 8 }, (_, i) => row({ place_name: `Hotel Plaza ${i}`, address: 'Calle 25, La Habana', source: 'google', matchedCategory: 'lodging', latitude: 23.13 + i * 0.002, longitude: -82.39 })),
    ];
    const ours = row({ place_name: 'Hotel Nacional de Cuba', address: 'Calle O, Plaza de la Revolución, La Habana', source: 'supabase', tricigoCategory: 'hotel', specificity: 0.6, ...HOTEL });
    for (const q of ['Hotel Nacional', 'hotel nacional', 'Hotel Nacional de Cuba']) {
      const merged = mergeAddressResults({ query: q, origin: HAVANA, searchBox: rows, pois: [ours], streets: [], nominatim: [] });
      expect(merged[0]).toMatchObject({ place_name: 'Hotel Nacional de Cuba', ...HOTEL });
      expect(merged.length).toBeLessThanOrEqual(searchResultCap(q));
      expect(merged.some((r) => r.place_name.includes('4JVC'))).toBe(false);
    }
  });

  it('a resolved corner goes first, once, and replaces street hits next to it, never a business', () => {
    const corner = { address: 'Calle 23 y Calle 12, Vedado', latitude: 23.13921, longitude: -82.39537 };
    const merged = mergeAddressResults({
      query: '23 y 12',
      origin: HAVANA,
      searchBox: [row({ place_name: 'Calle 23', address: 'Calle 23, La Habana', source: 'google', matchedCategory: 'route', latitude: 23.1393, longitude: -82.3954 })],
      pois: [row({ place_name: 'Pan y Canela', address: 'Calle 23, Vedado', tricigoCategory: 'cafe', source: 'supabase', latitude: 23.1392, longitude: -82.3953 })],
      streets: [row({ place_name: 'Calle 23', address: 'Calle 23 e/ 10 y 12', category: 'street', source: 'supabase', latitude: 23.1391, longitude: -82.3952 })],
      nominatim: [],
      corner,
    });
    expect(merged[0]).toMatchObject({ place_name: corner.address, latitude: corner.latitude, longitude: corner.longitude, category: 'intersection' });
    expect(merged.filter((r) => r.place_name === corner.address)).toHaveLength(1);
    expect(merged.some((r) => r.place_name === 'Calle 23')).toBe(false);
    expect(merged.some((r) => r.place_name === 'Pan y Canela')).toBe(true);
  });

  it('a Nominatim street is a street and a code-only Nominatim item is cleaned', () => {
    const street = fromNominatim({ lat: '23.14', lon: '-82.38', name: 'Calle L', display_name: 'Calle L, Vedado, La Habana', class: 'highway', type: 'residential' });
    expect(street).toMatchObject({ source: 'nominatim', matchedCategory: 'highway', place_name: 'Calle L' });
    expect(fromNominatim({ lat: '0', lon: '0', name: 'X', display_name: 'X' })).toBeNull();
    const coded = fromNominatim({ lat: '23.08', lon: '-82.33', name: '4JVC+8MH', display_name: '4JVC+8MH, La Habana, Cuba', class: 'place', type: 'plus_code' });
    expect(coded === null || !isEligibleFreshRow(coded)).toBe(true);
  });
});

// ─── Component, through HTTP ───

let backend: FakeSupabase;
let nominatimRows: unknown[] = [];
let realFetch: typeof fetch;

const poi = (id: number, name: string, address: string, at: { latitude: number; longitude: number }, category = 'hotel') => ({
  id, name, display_name: name, category, tricigo_category: category, address, ...at, distance_m: id * 10, confidence: 0.9,
});

beforeEach(async () => {
  localStorage.clear();
  clearPoiCaches();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onFunction('search-places-google', () => json({ source: 'live', data: [] }));
  await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' });
  nominatimRows = [];
  realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://nominatim.openstreetmap.org/')) return json(nominatimRows);
    return realFetch(input, init);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const render = (props: Record<string, unknown> = {}) => {
  const onSelect = vi.fn();
  return renderScreen(AddressAutocomplete, { onSelect, mapboxToken: '', placeholder: 'Buscar', ...props }).then((screen) => ({ onSelect, screen }));
};

const options = () => [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent ?? '');

describe('web search box (TG-126 step 2)', () => {
  // Who signed in has 8 s and asks once; a guest has 3 s, and what the first question read makes the second one quick.
  it.each([['a guest', 2], ['who signed in', 1]])('a first search that the server cuts short (P33): %s asks %i times', async (who, times) => {
    const guest = who === 'a guest';
    if (guest) await getSupabaseClient().auth.signOut({ scope: 'local' });
    let cuts = 1;
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => (cuts-- > 0
      ? json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })
      : json([poi(1, 'Hotel Nacional de Cuba', 'Calle O, Plaza de la Revolución, La Habana', HOTEL)])));
    await render({ proximity: HAVANA });
    await typeInto(getField('Buscar'), 'Hotel Nacional');
    const asked = () => backend.requests.filter((r) => r.path.includes('search_pois_smart'));
    if (guest) await waitFor(() => expect(options()[0] ?? '').toContain('Hotel Nacional de Cuba'), 8000);
    else await waitFor(() => expect(asked()).toHaveLength(1), 8000);
    await flush();
    expect(asked()).toHaveLength(times);
    for (const { headers } of asked()) expect(/^Bearer [\w-]+\.[\w-]+\./.test(headers.authorization ?? '')).toBe(!guest);
  }, 20000);

  it('Hotel Nacional: our row wins over a high-specificity code and a different business within 100 m', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([poi(1, 'Hotel Nacional de Cuba', 'Calle O, Plaza de la Revolución, La Habana', HOTEL)]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: '4JVC+8MH', address: '4JVC+8MH, La Habana, Cuba', latitude: 23.1436, longitude: -82.3815, matchedCategory: 'plus_code', source: 'google' },
      { place_name: 'Bar Cabaret Parisién', address: 'Calle 21, La Habana', latitude: 23.1439, longitude: -82.3818, matchedCategory: 'bar', source: 'google' },
    ] }));
    const { onSelect } = await render({ proximity: HAVANA });
    await typeInto(getField('Buscar'), 'Hotel Nacional');
    await waitFor(() => expect(options()[0]).toContain('Hotel Nacional de Cuba'), 8000);
    expect(screenText()).not.toContain('4JVC');
    expect(screenText()).toContain('Bar Cabaret Parisién');
    await press(getByText('Hotel Nacional de Cuba'));
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ place_name: 'Hotel Nacional de Cuba', ...HOTEL });
  }, 20000);

  it('Capitolio in national mode: the code six km away is never an option', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([poi(1, 'Capitolio Nacional', 'La Habana Vieja, La Habana', CAPITOLIO, 'landmark')]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: '4JVC+8MH', address: '4JVC+8MH, La Habana, Cuba', latitude: 23.0813, longitude: -82.3347, source: 'google' },
    ] }));
    nominatimRows = [{ lat: '23.0813', lon: '-82.3347', name: '4JVC+8MH', display_name: '4JVC+8MH, Cuba', class: 'place', type: 'plus_code' }];
    await render();
    await typeInto(getField('Buscar'), 'Capitolio');
    await waitFor(() => expect(options()[0]).toContain('Capitolio Nacional'), 8000);
    expect(options()).toHaveLength(1);
  }, 20000);

  it('23 y 12: the corner is looked up in parallel and comes first, once', async () => {
    backend.onPath('/rest/v1/rpc/find_intersection_point', () => json([{ latitude: 23.13921, longitude: -82.39537, address: 'Calle 23 y Calle 12, Vedado' }]));
    backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Calle 23', address: 'Calle 23 e/ 10 y 12', latitude: 23.1391, longitude: -82.3952 }]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Calle 23', address: 'Calle 23, La Habana', latitude: 23.1393, longitude: -82.3954, matchedCategory: 'route', source: 'google' },
    ] }));
    for (const q of ['23 y 12', '23 esq. 12']) {
      const { onSelect, screen } = await render({ proximity: HAVANA });
      await typeInto(getField('Buscar'), q);
      await waitFor(() => expect(options()[0]).toContain('Calle 23 y Calle 12, Vedado'), 8000);
      expect(options().filter((o) => o.includes('Calle 23 y Calle 12'))).toHaveLength(1);
      const call = backend.requests.filter((r) => r.path.includes('find_intersection_point')).at(-1)!;
      expect(call.body).toMatchObject({ p_main: '23', p_cross1: '12', p_cross2: null, p_lat: HAVANA.latitude, p_lng: HAVANA.longitude });
      await press(getByText('Calle 23 y Calle 12, Vedado'));
      await flush();
      expect(onSelect.mock.calls[0]![0]).toMatchObject({ latitude: 23.13921, longitude: -82.39537 });
      await screen.unmount();
    }
  }, 30000);

  it('Pan y Canela: a corner miss keeps the business', async () => {
    backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([poi(1, 'Pan y Canela', 'Calle 23, Vedado, La Habana', { latitude: 23.14, longitude: -82.39 }, 'cafe')]));
    await render({ proximity: HAVANA });
    await typeInto(getField('Buscar'), 'Pan y Canela');
    await waitFor(() => expect(options()[0]).toContain('Pan y Canela'), 8000);
  }, 20000);

  it('far fuzzy streets give no option and the empty message, also for a short query', async () => {
    backend.onPath('/rest/v1/rpc/search_streets', () => json([
      { name: 'Calle Zzyx', address: 'Calle Zzyx', municipality: 'Matanzas', province: 'Matanzas', latitude: 23.05, longitude: -81.57 },
      { name: 'Calle Zzxa', address: 'Calle Zzxa', municipality: 'Holguín', province: 'Holguín', latitude: 20.88, longitude: -76.26 },
    ]));
    for (const q of ['Calle Zzxqv 98765', 'Zzxq']) {
      const { screen } = await render({ proximity: HAVANA });
      await typeInto(getField('Buscar'), q);
      await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
      expect(options()).toHaveLength(0);
      await screen.unmount();
    }
  }, 30000);

  it('two houses on one street within 100 m both reach the list (R1)', async () => {
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Calle Obispo #55', address: 'Calle Obispo #55, La Habana', latitude: 23.1395, longitude: -82.351, matchedCategory: 'street_address', source: 'google' },
      { place_name: 'Calle Obispo #57', address: 'Calle Obispo #57, La Habana', latitude: 23.1396, longitude: -82.3512, matchedCategory: 'street_address', source: 'google' },
    ] }));
    await render({ proximity: HAVANA });
    await typeInto(getField('Buscar'), 'obispo');
    await waitFor(() => {
      expect(options().some((o) => o.includes('Calle Obispo #55'))).toBe(true);
      expect(options().some((o) => o.includes('Calle Obispo #57'))).toBe(true);
    }, 8000);
  }, 20000);

  it('the empty message does not flash while the debounce runs', async () => {
    await render({ proximity: HAVANA });
    getField('Buscar').focus();
    await flush();
    await typeInto(getField('Buscar'), 'qq');
    expect(screenText()).not.toContain('No se encontraron direcciones');
  }, 20000);
});

// ─── Review round 1 (Codex tg126 code review) ───

describe('review round 1: B01 name strength before source precedence', () => {
  const spa = row({ place_name: 'Spa Hotel Nacional de Cuba', address: 'Calle O, La Habana', source: 'google', matchedCategory: 'spa', latitude: 23.14372, longitude: -82.38182 });
  const hotel = row({ place_name: 'Hotel Nacional de Cuba', address: 'Calle O, Plaza de la Revolución, La Habana', source: 'supabase', tricigoCategory: 'hotel', ...HOTEL });

  it('the exact hotel is first with its own point, whatever the order of the sources', () => {
    for (const q of ['Hotel Nacional de Cuba', 'Hotel Nacional']) {
      const a = mergeAddressResults({ query: q, origin: HAVANA, searchBox: [spa], pois: [hotel], streets: [], nominatim: [] });
      expect(a[0]).toMatchObject({ place_name: 'Hotel Nacional de Cuba', ...HOTEL });
      const b = mergeAddressResults({ query: q, origin: HAVANA, searchBox: [], pois: [hotel], streets: [], nominatim: [spa] });
      expect(b[0]).toMatchObject({ place_name: 'Hotel Nacional de Cuba', ...HOTEL });
    }
  });

  it('a business whose name contains another one is a distinct place', () => {
    expect(areDistinctNeighbours(spa, hotel)).toBe(true);
    const merged = mergeAddressResults({ query: 'Hotel Nacional de Cuba', origin: HAVANA, searchBox: [spa], pois: [hotel], streets: [], nominatim: [] });
    expect(merged.map((r) => r.place_name)).toEqual(expect.arrayContaining(['Hotel Nacional de Cuba', 'Spa Hotel Nacional de Cuba']));
  });
});

describe('review round 1: B02 numbered houses next to a generic street', () => {
  const street = row({ place_name: 'Calle Obispo', address: 'Calle Obispo', category: 'street', source: 'supabase', latitude: 23.13952, longitude: -82.35105 });
  const h55 = row({ place_name: 'Calle Obispo #55', address: 'Calle Obispo #55, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1395, longitude: -82.351 });
  const h57 = row({ place_name: 'Calle Obispo #57', address: 'Calle Obispo #57, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1396, longitude: -82.3512 });

  it('the adapter keeps both houses with their own points', () => {
    const merged = mergeAddressResults({ query: 'obispo', origin: HAVANA, searchBox: [h55, h57], pois: [], streets: [street], nominatim: [] });
    const names = merged.map((r) => r.place_name);
    expect(names).toEqual(expect.arrayContaining(['Calle Obispo', 'Calle Obispo #55', 'Calle Obispo #57']));
    expect(merged.find((r) => r.place_name === 'Calle Obispo #57')).toMatchObject({ latitude: 23.1396, longitude: -82.3512 });
  });

  it('the component lists both houses beside the local street', async () => {
    backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Calle Obispo', address: 'Calle Obispo', latitude: 23.13952, longitude: -82.35105 }]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Calle Obispo #55', address: 'Calle Obispo #55, La Habana', latitude: 23.1395, longitude: -82.351, matchedCategory: 'street_address', source: 'google' },
      { place_name: 'Calle Obispo #57', address: 'Calle Obispo #57, La Habana', latitude: 23.1396, longitude: -82.3512, matchedCategory: 'street_address', source: 'google' },
    ] }));
    const { onSelect } = await render({ proximity: HAVANA });
    await typeInto(getField('Buscar'), 'obispo');
    await waitFor(() => {
      expect(options().some((o) => o.includes('Calle Obispo #55'))).toBe(true);
      expect(options().some((o) => o.includes('Calle Obispo #57'))).toBe(true);
    }, 8000);
    await press(getByText('Calle Obispo #57'));
    await flush();
    expect(onSelect.mock.calls[0]![0]).toMatchObject({ latitude: 23.1396, longitude: -82.3512 });
  }, 20000);
});

// A box whose origin the test moves, like the booking map does.
const HOLGUIN = { latitude: 20.8872, longitude: -76.2631 };
let moveOrigin: (o: { latitude: number; longitude: number }) => void = () => undefined;
function OriginHarness(props: { onSelect: (r: AddressResult) => void; savedLocations?: unknown[] }) {
  const [origin, setOrigin] = useState<{ latitude: number; longitude: number }>(HAVANA);
  moveOrigin = setOrigin;
  return <AddressAutocomplete onSelect={props.onSelect} mapboxToken="" placeholder="Buscar" proximity={origin} savedLocations={props.savedLocations as never} />;
}
const renderMoving = async (savedLocations?: unknown[]) => {
  const onSelect = vi.fn();
  const screen = await renderScreen(OriginHarness, { onSelect, savedLocations });
  return { onSelect, screen };
};
const setOrigin = async (o: { latitude: number; longitude: number }) => {
  await act(async () => { moveOrigin(o); });
  await flush();
};
/** search_pois_smart answers the Havana hotel only to a search from La Habana. */
const havanaOnlyHotel = (gate?: Promise<void>) => backend.onPath('/rest/v1/rpc/search_pois_smart', async (req) => {
  const body = req.body as { lat?: number | null };
  const fromHavana = body.lat != null && Math.abs(body.lat - HAVANA.latitude) < 1;
  if (fromHavana && gate) await gate;
  return json(fromHavana ? [poi(1, 'Hotel Nacional de Cuba', 'Calle O, Plaza de la Revolución, La Habana', HOTEL)] : []);
});
const poiCalls = () => backend.requests.filter((r) => r.path.includes('search_pois_smart')).map((r) => r.body as { query: string; lat: number | null });

describe('review round 1: B04 a new origin drops the search of the old one', () => {
  it('during the debounce', async () => {
    havanaOnlyHotel();
    await renderMoving();
    await typeInto(getField('Buscar'), 'Hotel Nacional');
    await setOrigin(HOLGUIN);
    await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
    expect(options().some((o) => o.includes('Hotel Nacional de Cuba'))).toBe(false);
    expect(poiCalls().every((c) => Math.abs((c.lat ?? 0) - HOLGUIN.latitude) < 1)).toBe(true);
  }, 20000);

  it('during the request', async () => {
    let release!: () => void;
    havanaOnlyHotel(new Promise<void>((r) => { release = r; }));
    await renderMoving();
    await typeInto(getField('Buscar'), 'Hotel Nacional');
    await waitFor(() => expect(poiCalls().length).toBeGreaterThan(0), 8000);
    await setOrigin(HOLGUIN);
    await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
    release();
    await new Promise((r) => setTimeout(r, 400));
    await flush();
    expect(options().some((o) => o.includes('Hotel Nacional de Cuba'))).toBe(false);
    expect(screenText()).toContain('No se encontraron direcciones');
  }, 20000);

  it('after the list is visible', async () => {
    havanaOnlyHotel();
    await renderMoving();
    await typeInto(getField('Buscar'), 'Hotel Nacional');
    await waitFor(() => expect(options()[0]).toContain('Hotel Nacional de Cuba'), 8000);
    await setOrigin(HOLGUIN);
    await waitFor(() => expect(screenText()).toContain('No se encontraron direcciones'), 8000);
    expect(options().some((o) => o.includes('Hotel Nacional de Cuba'))).toBe(false);
  }, 20000);
});

describe('review round 1: B05 Enter never picks a row of the previous query', () => {
  it('editing then pressing Enter before the new answer selects nothing', async () => {
    havanaOnlyHotel();
    const { onSelect } = await renderMoving();
    const field = getField('Buscar');
    await typeInto(field, 'Hotel Nacional');
    await waitFor(() => expect(options()[0]).toContain('Hotel Nacional de Cuba'), 8000);
    await typeInto(field, 'Capitolio');
    await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
    await flush();
    expect(onSelect).not.toHaveBeenCalled();
    expect(localStorage.getItem('tricigo_recent_addresses')).toBeNull();
    // A click on a leftover row does not pick it either.
    const stale = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('Hotel Nacional de Cuba')) as HTMLElement | undefined;
    if (stale) await press(stale);
    expect(onSelect).not.toHaveBeenCalled();
  }, 20000);
});

describe('review round 1: R01 recents keep neighbouring houses', () => {
  it('two houses picked one after the other both stay, and repeating one does not duplicate it', async () => {
    backend.onFunction('search-places-google', (req) => {
      const q = String((req.body as { query?: string }).query ?? '');
      const n = q.includes('57') ? 57 : 55;
      return json({ source: 'live', data: [{ place_name: `Calle Obispo #${n}`, address: `Calle Obispo #${n}, La Habana`, latitude: n === 55 ? 23.1395 : 23.13956, longitude: -82.351, matchedCategory: 'street_address', source: 'google' }] });
    });
    await renderMoving();
    const pick = async (q: string, name: string) => {
      await typeInto(getField('Buscar'), q);
      await press(await waitFor(() => getByText(name), 8000));
      await flush();
    };
    await pick('obispo 55', 'Calle Obispo #55');
    await pick('obispo 57', 'Calle Obispo #57');
    const recents = () => (JSON.parse(localStorage.getItem('tricigo_recent_addresses') ?? '[]') as AddressResult[]).map((r) => r.place_name);
    expect(recents()).toEqual(['Calle Obispo #57', 'Calle Obispo #55']);
    await pick('obispo 57 ', 'Calle Obispo #57');
    expect(recents()).toEqual(['Calle Obispo #57', 'Calle Obispo #55']);
  }, 30000);
});

describe('review round 1: B12 a saved place gives its details apart and no alias to recents', () => {
  it('Museo with Puerta azul', async () => {
    const saved = [{ label: 'Museo', address: 'Capitolio Nacional, Prado e/ Dragones y San José, La Habana Vieja, La Habana', latitude: CAPITOLIO.latitude, longitude: CAPITOLIO.longitude, kind: 'other', details: 'Puerta azul' }];
    const { onSelect } = await renderMoving(saved);
    getField('Buscar').focus();
    await act(async () => { getField('Buscar').dispatchEvent(new FocusEvent('focus')); });
    await flush();
    await press(await waitFor(() => getByText('Museo'), 8000));
    await flush();
    const picked = onSelect.mock.calls[0]![0] as AddressResult & { details?: string | null };
    expect(picked.details).toBe('Puerta azul');
    expect(picked.place_name).not.toBe('Museo');
    expect(picked.address).toBe(saved[0]!.address);
    expect(picked).toMatchObject(CAPITOLIO);
    const stored = localStorage.getItem('tricigo_recent_addresses') ?? '';
    expect(stored).not.toContain('Museo');
    expect(stored).not.toContain('Puerta azul');
    expect((getField('Buscar') as HTMLInputElement).value).not.toBe('Museo');
  }, 20000);
});

// ─── Review round 2 (Codex tg126 code review, FIX_NAO_CONFIRMADO) ───

describe('review round 2: B01 a business with another category is never the hotel', () => {
  const hotel = row({ place_name: 'Hotel Nacional de Cuba', address: 'Calle O, Plaza de la Revolución, La Habana', source: 'supabase', tricigoCategory: 'hotel', ...HOTEL });
  const spaAfter = row({ place_name: 'Hotel Nacional de Cuba Spa', address: 'Calle O, La Habana', source: 'google', matchedCategory: 'spa', latitude: 23.14372, longitude: -82.38182 });
  const spaBefore = row({ place_name: 'Spa Hotel Nacional de Cuba', address: 'Calle O, La Habana', source: 'google', matchedCategory: 'spa', latitude: 23.14372, longitude: -82.38182 });

  it('the spa with its qualifier before or after the name stays apart, and the hotel is first', () => {
    for (const spa of [spaAfter, spaBefore]) {
      expect(areDistinctNeighbours(spa, hotel)).toBe(true);
      for (const q of ['Hotel Nacional', 'Hotel Nacional de Cuba']) {
        for (const [searchBox, nominatim] of [[[spa], []], [[], [spa]]] as const) {
          const merged = mergeAddressResults({ query: q, origin: HAVANA, searchBox, pois: [hotel], streets: [], nominatim });
          expect(merged[0]).toMatchObject({ place_name: 'Hotel Nacional de Cuba', ...HOTEL });
          expect(merged.map((r) => r.place_name)).toContain(spa.place_name);
          expect(merged.find((r) => r.place_name === spa.place_name)).toMatchObject({ longitude: -82.38182 });
        }
      }
    }
  });

  it('the same hotel told by Google (lodging) and by us (hotel) is still one row', () => {
    const google = row({ place_name: 'Hotel Nacional de Cuba', address: 'Calle O, La Habana', source: 'google', matchedCategory: 'lodging', latitude: 23.14371, longitude: -82.38161 });
    const ours = row({ ...hotel, place_name: 'Hotel Nacional' });
    expect(areDistinctNeighbours(google, ours)).toBe(false);
    const generic = row({ ...google, matchedCategory: 'point_of_interest' });
    expect(areDistinctNeighbours(generic, ours)).toBe(false);
    const merged = mergeAddressResults({ query: 'Hotel Nacional', origin: HAVANA, searchBox: [google], pois: [hotel], streets: [], nominatim: [] });
    expect(merged.filter((r) => r.place_name.startsWith('Hotel Nacional'))).toHaveLength(1);
  });
});

describe('review round 2: B02 numbered addresses without # next to the generic street', () => {
  const street = row({ place_name: 'Calle Obispo', address: 'Calle Obispo', category: 'street', source: 'supabase', latitude: 23.13952, longitude: -82.35105 });
  const h55 = row({ place_name: 'Calle Obispo 55', address: 'Calle Obispo 55, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1395, longitude: -82.351 });
  const h57 = row({ place_name: 'Calle Obispo 57', address: 'Calle Obispo 57, La Habana', source: 'google', matchedCategory: 'street_address', latitude: 23.1396, longitude: -82.3512 });

  it('the adapter keeps the street and both houses, each with its point', () => {
    for (const q of ['Obispo 55', 'obispo']) {
      const merged = mergeAddressResults({ query: q, origin: HAVANA, searchBox: [h55, h57], pois: [], streets: [street], nominatim: [] });
      expect(merged.map((r) => r.place_name)).toEqual(expect.arrayContaining(['Calle Obispo', 'Calle Obispo 55', 'Calle Obispo 57']));
      expect(merged.find((r) => r.place_name === 'Calle Obispo 55')).toMatchObject({ latitude: 23.1395, longitude: -82.351 });
      expect(merged.find((r) => r.place_name === 'Calle Obispo 57')).toMatchObject({ latitude: 23.1396, longitude: -82.3512 });
    }
  });

  it('a number at the end of a business name is not a house number', () => {
    const cafe = row({ place_name: 'Café 1830', address: 'Malecón, La Habana', source: 'google', matchedCategory: 'cafe', latitude: 23.1395, longitude: -82.351 });
    const cafe2 = row({ place_name: 'Café 1830', address: 'Malecón, Vedado', source: 'supabase', tricigoCategory: 'cafe', latitude: 23.13951, longitude: -82.35101 });
    expect(areDistinctNeighbours(cafe, cafe2)).toBe(false);
    const route = row({ place_name: 'Calle 23', address: 'Calle 23, La Habana', source: 'google', matchedCategory: 'route', latitude: 23.1393, longitude: -82.3954 });
    const local23 = row({ place_name: 'Calle 23', address: 'Calle 23 e/ 10 y 12', category: 'street', source: 'supabase', latitude: 23.1391, longitude: -82.3952 });
    expect(areDistinctNeighbours(route, local23)).toBe(false);
  });

  it('the component lists both houses beside the street and each pick keeps its point', async () => {
    backend.onPath('/rest/v1/rpc/search_streets', () => json([{ name: 'Calle Obispo', address: 'Calle Obispo', latitude: 23.13952, longitude: -82.35105 }]));
    backend.onFunction('search-places-google', () => json({ source: 'live', data: [
      { place_name: 'Calle Obispo 55', address: 'Calle Obispo 55, La Habana', latitude: 23.1395, longitude: -82.351, matchedCategory: 'street_address', source: 'google' },
      { place_name: 'Calle Obispo 57', address: 'Calle Obispo 57, La Habana', latitude: 23.1396, longitude: -82.3512, matchedCategory: 'street_address', source: 'google' },
    ] }));
    for (const [name, point] of [['Calle Obispo 55', { latitude: 23.1395, longitude: -82.351 }], ['Calle Obispo 57', { latitude: 23.1396, longitude: -82.3512 }]] as const) {
      const { onSelect, screen } = await render({ proximity: HAVANA });
      await typeInto(getField('Buscar'), 'Obispo 55');
      await waitFor(() => {
        expect(options().some((o) => o.includes('Calle Obispo 55'))).toBe(true);
        expect(options().some((o) => o.includes('Calle Obispo 57'))).toBe(true);
      }, 8000);
      await press(getByText(name));
      await flush();
      expect(onSelect.mock.calls[0]![0]).toMatchObject(point);
      await screen.unmount();
    }
  }, 30000);
});

describe('review round 2: B05 a retyped query never picks the list of an earlier one', () => {
  const bloodBank = { latitude: 23.1201, longitude: -82.3901 };
  const metropolitano = { latitude: 23.1302, longitude: -82.3802 };
  const bancoBackend = () => backend.onPath('/rest/v1/rpc/search_pois_smart', () => json([
    poi(1, 'Banco de Sangre Provincial', 'Calle 23, Vedado, La Habana', bloodBank, 'hospital'),
    poi(2, 'Banco Metropolitano', 'Calle 23, Vedado, La Habana', metropolitano, 'bank'),
  ]));

  for (const how of ['Enter', 'click'] as const) {
    it(`Banco de Sangre → Banco → Banco de Sangre, then ${how} during the debounce`, async () => {
      bancoBackend();
      const { onSelect } = await renderMoving();
      const field = getField('Buscar');
      await typeInto(field, 'Banco de Sangre');
      await waitFor(() => expect(options().some((o) => o.includes('Banco de Sangre Provincial'))).toBe(true), 8000);
      await typeInto(field, 'Banco');
      await typeInto(field, 'Banco de Sangre');
      if (how === 'Enter') {
        await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      } else {
        const leftover = [...document.querySelectorAll('[role="option"]')].find((o) => o.textContent?.includes('Banco Metropolitano')) as HTMLElement | undefined;
        if (leftover) await press(leftover);
      }
      await flush();
      expect(onSelect).not.toHaveBeenCalled();
      expect(localStorage.getItem('tricigo_recent_addresses')).toBeNull();
      // The new generation's list enables the pick again.
      await waitFor(() => expect(options().some((o) => o.includes('Banco de Sangre Provincial'))).toBe(true), 8000);
      await press(getByText('Banco de Sangre Provincial'));
      await flush();
      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0]![0]).toMatchObject(bloodBank);
    }, 30000);
  }
});

describe('review v2 B15: a Nominatim row keeps its whole locality for the proximity decision', () => {
  const HOLGUIN_PARK = {
    lat: '20.8872', lon: '-76.2630', name: 'Parque Central',
    display_name: 'Parque Central, Calle Maceo, Reparto Norte, Holguín, Cuba',
    class: 'leisure', type: 'park',
  };

  it('the shown address stays short; a query naming the city in the 4th segment keeps the far row', () => {
    const r = fromNominatim(HOLGUIN_PARK)!;
    expect(r.address).not.toContain('Holguín');
    const merged = mergeAddressResults({ query: 'Parque Central Holguín', origin: HAVANA, searchBox: [], pois: [], streets: [], nominatim: [r] });
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ latitude: 20.8872, longitude: -76.263 });
  });

  it('the same query without the city still respects proximity', () => {
    const r = fromNominatim(HOLGUIN_PARK)!;
    expect(mergeAddressResults({ query: 'Parque Central', origin: HAVANA, searchBox: [], pois: [], streets: [], nominatim: [r] })).toHaveLength(0);
  });

  it('a city even further down the text (5th segment) also counts', () => {
    const r = fromNominatim({ ...HOLGUIN_PARK, display_name: 'Parque Central, Calle Maceo, Reparto Norte, Consejo Popular Centro, Holguín, Cuba' })!;
    expect(isNearbyOrNamed(r, HAVANA, 'parque central holguin')).toBe(true);
  });
});
