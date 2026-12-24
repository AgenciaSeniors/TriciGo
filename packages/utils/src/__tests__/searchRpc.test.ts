// P33: the first search after a quiet while was cut at 3 s (57014) because it ran as `anon`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearPoiCaches, searchPoisSupabase, searchStreetsSupabase, type SearchOutcome } from '../geo';
import { askSearchRpc, setSearchSession } from '../searchRpc';

const KEY = 'sb_publishable_test';
const ROW = { name: 'Coppelia', address: 'Calle 23', latitude: 23.139, longitude: -82.382, municipality: 'Plaza', province: 'La Habana', category: 'ice_cream' };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const cutShort = () => answer(500, { code: '57014', message: 'canceling statement due to statement timeout' });
const rows = () => answer(200, [ROW]);

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const bearers = () => fetchMock.mock.calls.map(([, init]) => (init.headers as Record<string, string>).Authorization);
const respond = (...answers: (() => Response)[]) => { for (const a of answers) fetchMock.mockImplementationOnce(async () => a()); };

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://db.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', KEY);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  clearPoiCaches();
});
afterEach(() => {
  setSearchSession(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const ask = (signal?: AbortSignal) => askSearchRpc('search_pois_smart', { query: 'coppelia' }, signal);

describe('who asks', () => {
  it('the person, when there is a session, and the public key stays as the key of the project', async () => {
    setSearchSession(async () => 'token-of-the-person');
    respond(rows);
    expect(await ask()).toEqual([ROW]);
    expect(bearers()).toEqual(['Bearer token-of-the-person']);
    expect((fetchMock.mock.calls[0]![1].headers as Record<string, string>).apikey).toBe(KEY);
  });

  it.each([
    ['nobody registered a session', null],
    ['there is no session', async () => null],
    ['it cannot be read', async () => { throw new Error('locked'); }],
  ])('the public key when %s', async (_when, read) => {
    setSearchSession(read);
    respond(rows);
    expect(await ask()).toEqual([ROW]);
    expect(bearers()).toEqual([`Bearer ${KEY}`]);
  });

  it('the public key when the session takes long to be renewed: the search does not wait for it', async () => {
    vi.useFakeTimers();
    setSearchSession(() => new Promise(() => undefined));
    respond(rows);
    const asked = ask();
    await vi.advanceTimersByTimeAsync(400);
    expect(await asked).toEqual([ROW]);
    expect(bearers()).toEqual([`Bearer ${KEY}`]);
  });

  it('the public key after the server does not take the token', async () => {
    setSearchSession(async () => 'expired');
    respond(() => answer(401, { code: 'PGRST301' }), rows);
    expect(await ask()).toEqual([ROW]);
    expect(bearers()).toEqual(['Bearer expired', `Bearer ${KEY}`]);
  });
});

describe('a question the server cut short', () => {
  it('is asked once more, and its answer is used', async () => {
    respond(cutShort, rows);
    const outcome: SearchOutcome = {};
    const found = await searchPoisSupabase('coppelia', null, 10, undefined, outcome);
    expect(found.map((r) => r.place_name)).toEqual(['Coppelia']);
    expect(outcome.failed).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is not asked a third time', async () => {
    respond(cutShort, cutShort, rows);
    const outcome: SearchOutcome = {};
    expect(await searchPoisSupabase('coppelia', null, 10, undefined, outcome)).toEqual([]);
    expect(outcome.failed).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('the same for the streets', async () => {
    respond(cutShort, () => answer(200, [{ ...ROW, name: 'Calle 23', address: 'Calle 23 e/ L y M' }]));
    expect((await searchStreetsSupabase('23')).map((r) => r.place_name)).toEqual(['Calle 23']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is not asked again for a person who is signed in: it already had 8 s, and another 8 would run for nobody', async () => {
    setSearchSession(async () => 'token');
    respond(cutShort, rows);
    expect(await ask()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['another error of the server', () => answer(500, { code: 'XX000' })],
    ['an answer that is not JSON', () => new Response('upstream error', { status: 502 })],
  ])('%s is not asked again', async (_what, failure) => {
    respond(failure, rows);
    expect(await ask()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('no connection is not asked again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));
    expect(await ask()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('is not asked again for a text that was already changed', async () => {
    const typing = new AbortController();
    fetchMock.mockImplementation(async () => {
      typing.abort();
      return cutShort();
    });
    expect(await ask(typing.signal)).toBeNull();
    expect(await ask(typing.signal)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('the same for the streets, which are also left when the text changes', async () => {
    const typing = new AbortController();
    let left = false;
    fetchMock.mockImplementation(async (_url, init) => {
      typing.abort();
      left = init.signal!.aborted;
      return cutShort();
    });
    expect(await searchStreetsSupabase('coppelia', null, 8, undefined, typing.signal)).toEqual([]);
    expect(left).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([['with a session', 'token', 8500, 9500], ['without one', null, 5500, 6500]])('waits a little more than the server does, %s', async (_who, token, still, gone) => {
    vi.useFakeTimers();
    setSearchSession(async () => token);
    fetchMock.mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }));
    let done = false;
    const asked = ask().then((r) => { done = true; return r; });
    await vi.advanceTimersByTimeAsync(still);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(gone - still);
    expect(await asked).toBeNull();
  });
});
