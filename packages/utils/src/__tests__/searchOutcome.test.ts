// TG-408: a search service answers an empty list both when there is nothing and
// when nobody answered. `SearchOutcome` tells the two apart.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearPoiCaches,
  searchAddress,
  searchAddressGoogle,
  searchAddressSearchBox,
  searchAddressUnified,
  searchPoisSupabase,
  searchStreetsSupabase,
  type SearchBoxResult,
  type SearchOutcome,
} from '../geo';

type Client = Parameters<typeof searchAddressGoogle>[1];
const plainFetch = globalThis.fetch;
const answer = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }));
const noNetwork = () => vi.fn(async () => { throw new TypeError('Network request failed'); });
const google = (result: { data: unknown; error: unknown }) => ({ functions: { invoke: vi.fn(async () => result) } }) as unknown as Client;
const googleDown = google({ data: null, error: new Error('FunctionsFetchError') });
const googleEmpty = google({ data: { data: [] }, error: null });

beforeEach(() => {
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://utils-test.supabase.co');
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'sb_publishable_test');
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  clearPoiCaches();
});

afterEach(() => {
  globalThis.fetch = plainFetch;
  vi.unstubAllEnvs();
});

const services: [string, (outcome: SearchOutcome) => Promise<SearchBoxResult[]>, unknown][] = [
  ['searchPoisSupabase', (o) => searchPoisSupabase('hotel', null, 6, undefined, o), []],
  ['searchStreetsSupabase', (o) => searchStreetsSupabase('hotel', null, 8, o), []],
  ['searchAddressSearchBox', (o) => searchAddressSearchBox('hotel', null, undefined, 10, o), { features: [] }],
];

describe.each(services)('%s', (_, search, emptyAnswer) => {
  it.each([
    ['no network', noNetwork],
    ['an error status', () => answer({ message: 'Unavailable' }, 503)],
    ['an answer of another shape', () => answer({ message: 'nope' })],
  ])('notes that it got no answer: %s', async (__, fetchMock) => {
    globalThis.fetch = fetchMock() as unknown as typeof fetch;
    const outcome: SearchOutcome = {};
    expect(await search(outcome)).toEqual([]);
    expect(outcome.failed).toBe(true);
  });

  it('does not call an empty answer a failure', async () => {
    globalThis.fetch = answer(emptyAnswer) as unknown as typeof fetch;
    const outcome: SearchOutcome = {};
    expect(await search(outcome)).toEqual([]);
    expect(outcome.failed).toBeUndefined();
  });
});

describe('a copy in memory', () => {
  it('of our places is not an answer of the server', async () => {
    globalThis.fetch = answer([{ name: 'Hotel Nacional', address: 'Calle O', latitude: 23.1, longitude: -82.3 }]) as unknown as typeof fetch;
    const first: SearchOutcome = {};
    await searchPoisSupabase('hotel', null, 6, undefined, first);
    expect(first).toEqual({});
    globalThis.fetch = noNetwork() as unknown as typeof fetch;
    const again: SearchOutcome = {};
    expect((await searchPoisSupabase('hotel', null, 6, undefined, again)).map((row) => row.place_name)).toEqual(['Hotel Nacional']);
    expect(again).toEqual({ saved: true });
  });

  it('of the last-resort geocoder is not one either', async () => {
    globalThis.fetch = answer({ features: [{ properties: { full_address: 'Calle Martí, Baracoa' }, geometry: { coordinates: [-74.5, 20.35] } }] }) as unknown as typeof fetch;
    const first: SearchOutcome = {};
    expect(await searchAddress('marti baracoa', 5, null, first)).toHaveLength(1);
    expect(first).toEqual({});
    globalThis.fetch = noNetwork() as unknown as typeof fetch;
    const again: SearchOutcome = {};
    expect(await searchAddress('marti baracoa', 5, null, again)).toHaveLength(1);
    expect(again).toEqual({ saved: true });
  });
});

describe('searchAddressUnified', () => {
  const run = async (client: Client, fetchMock: unknown) => {
    globalThis.fetch = fetchMock as typeof fetch;
    const outcome: SearchOutcome = {};
    const rows = await searchAddressUnified('hotel', client, null, undefined, 10, undefined, outcome);
    return { rows, failed: outcome.failed };
  };

  it('fails only when neither provider answers', async () => {
    expect(await run(googleDown, noNetwork())).toEqual({ rows: [], failed: true });
    expect(await run(googleDown, answer({ features: [] }))).toEqual({ rows: [], failed: undefined });
    expect(await run(googleEmpty, noNetwork())).toEqual({ rows: [], failed: undefined });
  });

  it('counts the daily cap of Google as no answer from it', async () => {
    const capped = google({ data: { data: [], fallback: 'mapbox', reason: 'daily_cap' }, error: null });
    expect((await run(capped, noNetwork())).failed).toBe(true);
    expect((await run(capped, answer({ features: [] }))).failed).toBeUndefined();
  });

  it('works as before for a caller that does not ask', async () => {
    globalThis.fetch = noNetwork() as unknown as typeof fetch;
    expect(await searchAddressUnified('hotel', googleDown)).toEqual([]);
  });
});
