import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real handler. Replaced: supabase-js (the session and issue_business_quote, whose rules
// supabase/tests/00846 checks), the rate limiter and the router.
const world = vi.hoisted(() => ({
  user: null as { id: string } | null,
  checks: [] as Record<string, unknown>[],
  calls: [] as { fn: string; args: Record<string, unknown> }[],
  check: null as null | { code: string; message: string; details?: string },
  answer: { data: null as unknown, error: null as null | { code: string; message: string; details?: string } },
  full: false,
  buckets: [] as unknown[][],
  routed: [] as string[],
  road: { distance: 6400.4, duration: 700 } as null | { distance: number; duration: number },
  authDown: false,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: { getUser: async (t: string) => (world.authDown
      ? { data: { user: null }, error: { name: 'AuthRetryableFetchError', status: 0 } }
      : { data: { user: t === 'good' ? world.user : null }, error: t === 'good' ? null : { name: 'AuthApiError', status: 403 } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => { 
      if (fn === 'business_quote_check') { world.checks.push(args); return { data: null, error: world.check }; }
      world.calls.push({ fn, args }); return world.answer;
    },
  }),
}));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: async (...bucket: unknown[]) => { world.buckets.push(bucket); return { allowed: !world.full, remaining: 1, retryAfterMs: 9, source: 'db' }; },
  rateLimitResponse: () => new Response('{}', { status: 429 }),
}));

let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => ({ SUPABASE_URL: 'https://fake.invalid', SUPABASE_SERVICE_ROLE_KEY: 'k', MAPBOX_ACCESS_TOKEN: 'secret-tok', ALLOWED_ORIGINS: 'https://tricigo.com' } as Record<string, string>)[k] },
    serve: (h: typeof handler) => { handler = h; },
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    world.routed.push(url);
    return new Response(JSON.stringify({ routes: world.road ? [world.road] : [] }), { status: 200 });
  }));
  await import('./index');
});

const USER = 'c0000000-0000-4000-8000-000000000003';
const ACCOUNT = 'aaaaaaaa-0000-4000-8000-00000000000a';
const ASK = {
  corporate_account_id: ACCOUNT, service_type: 'triciclo_basico',
  pickup: { lat: 23.1352, lng: -82.3597 }, dropoff: { lat: 23.1426, lng: -82.3809 },
};
const QUOTE = { quote_id: 'q', fare_cup: 1896, enough_funds: true };
beforeEach(() => {
  Object.assign(world, { user: { id: USER }, checks: [], check: null, calls: [], answer: { data: QUOTE, error: null }, full: false, buckets: [], routed: [], road: { distance: 6400.4, duration: 700 }, authDown: false });
});
async function ask(body: unknown = ASK, init: { token?: string; method?: string; origin?: string } = {}) {
  const method = init.method ?? 'POST';
  const res = await handler(new Request('https://fake.invalid/quote-business-delivery', {
    method,
    headers: { ...(init.token === '' ? {} : { Authorization: `Bearer ${init.token ?? 'good'}` }), ...(init.origin ? { Origin: init.origin } : {}) },
    ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  }));
  const text = await res.text();
  return { status: res.status, body: text.startsWith('{') ? JSON.parse(text) : text, headers: res.headers };
}

describe('quote-business-delivery', () => {
  it('measures the route itself and gives back the price of the database', async () => {
    expect(await ask()).toMatchObject({ status: 200, body: QUOTE });
    expect(world.calls).toEqual([{ fn: 'issue_business_quote', args: {
      p_user_id: USER, p_account_id: ACCOUNT, p_service_type: 'triciclo_basico',
      p_pickup_lat: 23.1352, p_pickup_lng: -82.3597, p_dropoff_lat: 23.1426, p_dropoff_lng: -82.3809,
      p_distance_m: 6400, p_duration_s: 700, p_route_source: 'mapbox',
    } }]);
    expect(world.routed).toEqual([expect.stringContaining('access_token=secret-tok')]);
    expect(world.buckets).toEqual([[`business-quote:${USER}`, 60, 3_600_000]]);
  });

  it('ignores a price, a distance, a weather, a person and a source sent by the caller', async () => {
    await ask({ ...ASK, fare_cup: 1, distance_m: 1, duration_s: 1, surge_multiplier: 3, user_id: 'other', p_user_id: 'other', route_source: 'osrm' });
    expect(world.calls[0]!.args).toMatchObject({ p_user_id: USER, p_distance_m: 6400, p_duration_s: 700, p_route_source: 'mapbox' });
    expect(Object.keys(world.calls[0]!.args)).toHaveLength(10);
  });

  it('a person of another business does not reach the router', async () => {
    world.check = { code: 'P0001', message: 'No perteneces a este negocio.', details: 'not_business_member' };
    expect(await ask()).toMatchObject({ status: 403, body: { error: 'not_business_member', message: 'No perteneces a este negocio.' } });
    expect([world.checks, world.routed.length, world.calls.length]).toEqual([[{ p_user_id: USER, p_account_id: ACCOUNT }], 0, 0]);
  });

  it.each([['no session', ''], ['a bad session', 'expired']])('with %s it stops before anything else', async (_, token) => {
    expect((await ask(ASK, { token })).status).toBe(401);
    expect([world.calls.length, world.routed.length, world.buckets.length]).toEqual([0, 0, 0]);
  });

  it('when the session cannot be checked, it does not say that the session is over', async () => {
    world.authDown = true;
    expect(await ask()).toMatchObject({ status: 503, body: { error: 'quote_unavailable' } });
    expect(world.routed).toEqual([]);
  });

  it('without a route there is no price', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {});
    world.road = null;
    expect(await ask()).toMatchObject({ status: 503, body: { error: 'route_unavailable', message: expect.stringContaining('ruta') } });
    expect([world.routed.length, world.calls.length]).toEqual([2, 0]);
    expect(String(log.mock.calls)).not.toContain('secret-tok');
    log.mockRestore();
  });

  it.each([['road', { distance: 200_001, duration: 700 }], ['time', { distance: 6400, duration: 86_401 }]])('a %s the table does not take is too far, not a failure', async (_, road) => {
    world.road = road;
    expect(await ask()).toMatchObject({ status: 400, body: { error: 'too_far' } });
    expect(world.calls).toEqual([]);
  });

  it('a person who asks too often does not reach the router', async () => {
    world.full = true;
    expect((await ask()).status).toBe(429);
    expect([world.buckets.length, world.calls.length, world.routed.length]).toEqual([1, 0, 0]);
  });

  it.each([
    ['nothing', {}, 'invalid_request'], ['something that is not JSON', 'hola', 'invalid_request'], ['null', 'null', 'invalid_request'],
    ['a company that is not an id', { ...ASK, corporate_account_id: "x' or 1=1" }, 'invalid_request'],
    ['no vehicle', { ...ASK, service_type: undefined }, 'invalid_request'],
    ['a point outside Cuba', { ...ASK, dropoff: { lat: 25.76, lng: -80.19 } }, 'outside_cuba'],
    ['a point that is not numbers', { ...ASK, pickup: { lat: '23.1', lng: '-82.3' } }, 'outside_cuba'],
    ['another province', { ...ASK, dropoff: { lat: 20.02, lng: -75.82 } }, 'too_far'],
  ])('%s is refused before the router', async (_, body, error) => {
    expect(await ask(body)).toMatchObject({ status: 400, body: { error } });
    expect([world.calls.length, world.routed.length]).toEqual([0, 0]);
  });

  it.each([['not_business_member', 403], ['business_booking_not_allowed', 403], ['business_not_in_pilot', 409], ['corporate_not_approved', 409],
    ['corporate_service_type_not_allowed', 409], ['service_not_available', 409]])('%s reaches the person with its text', async (details, status) => {
    world.answer = { data: null, error: { code: 'P0001', message: 'Texto para la persona.', details } };
    expect(await ask()).toMatchObject({ status, body: { error: details, message: 'Texto para la persona.' } });
  });

  it('before the migration it says it is not available, and never works out a price of its own', async () => {
    world.check = { code: 'PGRST202', message: 'Could not find the function' };
    expect(await ask()).toMatchObject({ status: 503, body: { error: 'quote_unavailable' } });
  });

  it('an error of the database stays in the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    world.answer = { data: null, error: { code: '23514', message: 'violates check constraint', details: 'Failing row contains (secret)' } };
    expect(await ask()).toMatchObject({ status: 500, body: { error: 'quote_failed' } });
    expect(String(log.mock.calls)).not.toContain('secret');
    log.mockRestore();
  });

  it('answers only our pages, and only to POST', async () => {
    expect((await ask(ASK, { method: 'OPTIONS', origin: 'https://tricigo.com' })).headers.get('Access-Control-Allow-Origin')).toBe('https://tricigo.com');
    expect((await ask(ASK, { method: 'OPTIONS', origin: 'https://evil.example' })).headers.get('Access-Control-Allow-Origin')).toBe('');
    expect((await ask(ASK, { method: 'GET' })).status).toBe(405);
  });
});
