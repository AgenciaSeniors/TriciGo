import { rankSearchResults, scoreSearchResult } from '../addressSearch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPoiCaches, lookupIntersectionPoint, searchAddress, searchAddressGoogle,
  searchAddressSearchBox, searchOriginInCuba, searchPoisSupabase,
  searchStreetsSupabase, suggestCrossStreetsSupabase,
} from '../geo';

const havana = { latitude: 23.1352, longitude: -82.3597 };
const santiago = { latitude: 20.0247, longitude: -75.8219 };
const paraguay = { latitude: -25.4572, longitude: -54.5894 };

beforeEach(() => {
  for (const prefix of ['EXPO_PUBLIC', 'NEXT_PUBLIC']) {
    vi.stubEnv(prefix + '_SUPABASE_URL', 'https://test.supabase.co');
    vi.stubEnv(prefix + '_SUPABASE_ANON_KEY', 'anon.test');
    vi.stubEnv(prefix + '_MAPBOX_TOKEN', 'pk.test');
  }
  clearPoiCaches();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('searchOriginInCuba (QA R5-07)', () => {
  it.each([havana, santiago, { latitude: 23.7, longitude: -85.2 }])('keeps a Cuban point: %j', (point) => {
    const withAltitude = { ...point, altitude: 10 };
    expect(searchOriginInCuba(withAltitude)).toEqual(point);
  });

  it.each([
    paraguay,
    { latitude: 25.7617, longitude: -80.1918 },
    { latitude: 24.5551, longitude: -81.78 },
    { latitude: 23.71, longitude: -82.36 },
    { latitude: NaN, longitude: -82.36 },
    { latitude: 23.1, longitude: Infinity },
    null, undefined,
  ])('drops an absent, invalid or foreign point: %j', (point) => {
    expect(searchOriginInCuba(point)).toBeNull();
  });
});

describe('localizeMapboxAddress (QA R5-06)', () => {
  it.each([
    ['Havana, Havana Province, Cuba', 'La Habana'],
    ['Old Havana, Havana Province, Cuba', 'La Habana Vieja, La Habana'],
    ['Las Tunas, Las Tunas Province, Cuba', 'Las Tunas'],
    ['Santiago de Cuba, Santiago de Cuba Province, Cuba', 'Santiago de Cuba'],
    ['Pinar del Río Province, Cuba, Cuba', 'Pinar del Río'],
    ['Jatibonico, Provincia de Sancti Spíritus, Cuba', 'Jatibonico, Sancti Spíritus'],
    ['Provincia de Las Tunas, Cuba', 'Las Tunas'],
    ['Cuba, Cuba', ''],
    ['Calle 23, Vedado, La Habana', 'Calle 23, Vedado, La Habana'],
    ['', ''], [null, ''], [undefined, ''],
  ])('localizes %j as %j', async (input, expected) => {
    const { localizeMapboxAddress } = await import('../mapboxAddress');
    expect(localizeMapboxAddress(input)).toBe(expected);
  });
});

function stubResponse(payload: unknown) {
  const spy = vi.fn(async (_url: unknown, _init?: RequestInit) =>
    new Response(JSON.stringify(payload), { status: 200 }));
  vi.stubGlobal('fetch', spy);
  return spy;
}

function bodyOf(spy: ReturnType<typeof stubResponse>) {
  expect(spy).toHaveBeenCalledOnce();
  return JSON.parse(String(spy.mock.calls[0]![1]?.body));
}

function mapboxFeature(fullAddress: string) {
  return {
    properties: { name: 'Cine Capitolio', full_address: fullAddress },
    geometry: { coordinates: [-76.9511, 20.9617] },
  };
}

describe('provider requests from outside Cuba', () => {
  it('sends null coordinates to search_pois_smart', async () => {
    const spy = stubResponse([]);
    await searchPoisSupabase('capitolio', paraguay);
    expect(String(spy.mock.calls[0]?.[0])).toContain('/rpc/search_pois_smart');
    expect(bodyOf(spy)).toMatchObject({ lat: null, lng: null });
  });

  it('keeps the Havana coordinates for search_pois_smart', async () => {
    const spy = stubResponse([]);
    await searchPoisSupabase('capitolio', havana);
    expect(bodyOf(spy)).toMatchObject({ lat: 23.1352, lng: -82.3597 });
  });

  it('shares the national POI cache between a foreign origin and no origin', async () => {
    const spy = stubResponse([{ name: 'El Capitolio', latitude: 23.1351, longitude: -82.3596 }]);
    const national = await searchPoisSupabase('capitolio', null);
    expect(national).toHaveLength(1);
    expect(await searchPoisSupabase('capitolio', paraguay)).toEqual(national);
    expect(spy).toHaveBeenCalledOnce();
  });

  it('sends null coordinates to search_streets', async () => {
    const spy = stubResponse([]);
    await searchStreetsSupabase('reina', paraguay);
    expect(String(spy.mock.calls[0]?.[0])).toContain('/rpc/search_streets');
    expect(bodyOf(spy)).toMatchObject({ lat: null, lng: null });
  });

  it('restricts Search Box to Cuba without proximity and localizes only the address', async () => {
    const spy = stubResponse({ features: [mapboxFeature('Las Tunas, Las Tunas Province, Cuba')] });
    const [result] = await searchAddressSearchBox('capitolio', paraguay);
    const params = new URL(String(spy.mock.calls[0]![0])).searchParams;
    expect(params.get('country')).toBe('cu');
    expect(params.has('proximity')).toBe(false);
    expect(result).toMatchObject({
      address: 'Las Tunas', full_address: 'Las Tunas', place_name: 'Cine Capitolio',
    });
  });

  it('uses the Search Box name when the localized address is empty', async () => {
    stubResponse({ features: [mapboxFeature('Cuba, Cuba')] });
    const [result] = await searchAddressSearchBox('capitolio', paraguay);
    expect(result).toMatchObject({ address: 'Cine Capitolio', full_address: '', place_name: 'Cine Capitolio' });
  });

  it('restricts geocode v6 to Cuba without proximity and localizes its address', async () => {
    const spy = stubResponse({ features: [mapboxFeature('Las Tunas, Las Tunas Province, Cuba')] });
    const [result] = await searchAddress('capitolio', 5, paraguay);
    const url = new URL(String(spy.mock.calls[0]![0]));
    expect(url.pathname).toContain('/search/geocode/v6/forward');
    expect(url.searchParams.get('country')).toBe('cu');
    expect(url.searchParams.has('proximity')).toBe(false);
    expect(result?.address).toBe('Las Tunas');
  });

  it('does not send foreign proximity to the Google EF', async () => {
    const invoke = vi.fn(async (_name: string, _opts: { body?: unknown }) => ({ data: { data: [] }, error: null }));
    await searchAddressGoogle('capitolio', { functions: { invoke } }, paraguay);
    expect(invoke).toHaveBeenCalledWith('search-places-google', {
      body: { query: 'capitolio', proximity: undefined, limit: 10, session_token: undefined },
    });
  });

  it('sends null coordinates to find_intersection_point', async () => {
    const spy = stubResponse([]);
    await lookupIntersectionPoint('23', 'L', undefined, paraguay);
    expect(String(spy.mock.calls[0]?.[0])).toContain('/rpc/find_intersection_point');
    expect(bodyOf(spy)).toMatchObject({ p_lat: null, p_lng: null });
  });

  it('sends null coordinates to suggest_cross_streets', async () => {
    const spy = stubResponse([]);
    await suggestCrossStreetsSupabase('23', paraguay);
    expect(String(spy.mock.calls[0]?.[0])).toContain('/rpc/suggest_cross_streets');
    expect(bodyOf(spy)).toMatchObject({ p_lat: null, p_lng: null });
  });
});

describe('local Mapbox proximity is preserved', () => {
  it('biases Search Box to Havana', async () => {
    const spy = stubResponse({ features: [mapboxFeature('Havana, Havana Province, Cuba')] });
    await searchAddressSearchBox('capitolio', havana);
    expect(new URL(String(spy.mock.calls[0]![0])).searchParams.get('proximity')).toBe('-82.3597,23.1352');
  });

  it('biases geocode v6 to Havana', async () => {
    const spy = stubResponse({ features: [mapboxFeature('Havana, Havana Province, Cuba')] });
    await searchAddress('capitolio', 5, havana);
    expect(new URL(String(spy.mock.calls[0]![0])).searchParams.get('proximity')).toBe('-82.3597,23.1352');
  });
});

describe('ranking outside Cuba', () => {
  const results = [
    { ...santiago, place_name: 'X', address: 'Santiago de Cuba', source: 'supabase' as const },
    { latitude: 20.8872, longitude: -76.2631, place_name: 'X', address: 'Holguín', source: 'supabase' as const },
    { ...havana, place_name: 'X', address: 'La Habana', source: 'supabase' as const },
  ];

  it.each([paraguay, { latitude: 25.7617, longitude: -80.1918 }, { latitude: 23.71, longitude: -82.36 }])('ranks %j like no origin', (origin) => {
    expect(rankSearchResults(results, 'x', origin)).toEqual(rankSearchResults(results, 'x', null));
  });

  it.each(results)('scores a foreign origin like no origin: %j', (result) => {
    expect(scoreSearchResult(result, 'x', paraguay)).toBe(scoreSearchResult(result, 'x', null));
  });
});
