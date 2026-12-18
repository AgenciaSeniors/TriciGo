import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Execute Deno.serve with real shared helpers; only external boundaries are replaced.
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as { table: string; op: string; values: Row; filters: [string, unknown][] }[],
  reads: [] as string[],
  rideColumns: [] as string[],
  unexpected: [] as string[],
  user: { id: 'caller', email: 'caller@example.test' } as Row | null,
  authError: null as { message: string } | null,
  getUser: vi.fn(),
  rateLimit: vi.fn(),
  checkout: vi.fn(),
  net: vi.fn(),
}));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: fake.rateLimit,
  rateLimitResponse: (ms: number) => new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429, headers: { 'Retry-After': String(ms / 1000) },
  }),
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: { getUser: fake.getUser },
    from: (table: string) => {
      if (!(table in fake.tables)) {
        fake.unexpected.push(`table: ${table}`);
        throw new Error(`Unexpected table: ${table}`);
      }
      const filters: [string, unknown][] = [];
      let values: Row | undefined;
      let op = 'select';
      const run = (single: boolean) => {
        if (op === 'select') fake.reads.push(table);
        const rows = fake.tables[table].filter(r => filters.every(([k, v]) => Array.isArray(v) ? v.includes(r[k]) : r[k] === v));
        if (values) {
          fake.writes.push({ table, op, values: { ...values }, filters: [...filters] });
          if (op === 'insert') {
            const row = { id: 'intent-1', ...values };
            fake.tables[table].push(row);
            return { data: single ? { ...row } : [{ ...row }], error: null };
          }
          for (const row of rows) Object.assign(row, values);
        }
        return { data: single ? (rows[0] ? { ...rows[0] } : null) : rows.map(r => ({ ...r })), error: null };
      };
      const q = {
        select: (columns = '*') => {
          if (table === 'rides') fake.rideColumns.push(columns);
          return q;
        },
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (k: string, v: unknown[]) => { filters.push([k, v]); return q; },
        limit: () => q,
        insert: (v: Row) => { op = 'insert'; values = v; return q; },
        update: (v: Row) => { op = 'update'; values = v; return q; },
        single: async () => run(true),
        maybeSingle: async () => run(true),
        then: (ok: (v: unknown) => unknown, fail: (e: unknown) => unknown) => Promise.resolve(run(false)).then(ok, fail),
      };
      return q;
    },
  }),
}));
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TEST_ONLY' }),
  PUBLIC_SITE_URL: 'https://tricigo.com',
};
let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', fake.net);
  await import('./index.ts');
});
beforeEach(() => {
  vi.clearAllMocks();
  fake.tables = {
    users: [{ id: 'caller', role: 'customer', email: 'caller@example.test' }, { id: 'recipient', role: 'customer' }],
    platform_config: [{ key: 'stripe_enabled', value: true }, { key: 'exchange_rate_max_age_hours', value: 24 }],
    exchange_rates: [{ is_current: true, usd_cup_rate: 500, fetched_at: new Date().toISOString() }],
    payment_intents: [], wallet_accounts: [], corporate_accounts: [], corporate_employees: [], rides: [],
  };
  fake.writes = []; fake.reads = []; fake.unexpected = [];
  fake.rideColumns = [];
  fake.user = { id: 'caller', email: 'caller@example.test' }; fake.authError = null;
  fake.getUser.mockImplementation(async () => ({ data: { user: fake.user }, error: fake.authError }));
  fake.rateLimit.mockResolvedValue({ allowed: true, remaining: 4, retryAfterMs: 0 });
  fake.checkout.mockResolvedValue({ id: 'cs_test_session', url: 'https://checkout.stripe.test/session' });
  fake.net.mockImplementation(async (input: unknown) => {
    fake.unexpected.push(`fetch: ${String(input)}`);
    throw new Error(`Unexpected fetch: ${String(input)}`);
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { expect(fake.unexpected).toEqual([]); vi.restoreAllMocks(); });
afterAll(() => { vi.unstubAllGlobals(); });
const inserts = () => fake.writes.filter(w => w.op === 'insert');
async function rejected(res: Response, status: number, error: string) {
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error });
  expect(fake.writes).toEqual([]);
  expect(fake.checkout).not.toHaveBeenCalled();
  expect(fake.net).not.toHaveBeenCalled();
}

const call = (auth: string | null = 'Bearer test-token') => handler(new Request('https://example.supabase.co/functions/v1/create-ride-payment-link', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '192.0.2.1', ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify({ ride_id: 'ride-1' }),
}));
beforeEach(() => {
  fake.tables.rides = [{ id: 'ride-1', customer_id: 'caller', payment_method: 'tropipay', status: 'completed', payment_status: 'pending', final_fare_cup: 10000, exchange_rate_usd_cup: 500 }];
});
describe('create-ride-payment-link handler', () => {
  it('requires a session', async () => { await rejected(await call(null), 401, 'Missing authorization header'); });
  it.each(['missing user', 'auth error'])('rejects an invalid session: %s', async kind => {
    if (kind === 'missing user') fake.user = null;
    if (kind === 'auth error') fake.authError = { message: 'expired' };
    await rejected(await call(), 401, 'Invalid or expired token');
  });
  it('rejects another customer', async () => {
    fake.tables.rides[0].customer_id = 'other';
    await rejected(await call(), 403, 'Forbidden: only the ride customer can create the payment link');
  });
  it('reads only ride ownership and billing fields', async () => {
    await rejected(await call(), 503, 'not_configured');
    expect(fake.rideColumns).toEqual([
      'customer_id, payment_method, status, payment_status, payment_intent_id, final_fare_cup, exchange_rate_usd_cup',
    ]);
  });
  it('rejects an unknown ride', async () => {
    fake.tables.rides = [];
    await rejected(await call(), 404, 'ride_not_found');
  });
  it.each([
    ['payment_method', 'cash', 'invalid_payment_method'],
    ['status', 'in_progress', 'ride_not_completed'],
    ['payment_status', 'paid', 'payment_not_pending'],
  ])('rejects %s = %s', async (key, value, error) => {
    fake.tables.rides[0][key] = value;
    await rejected(await call(), 400, error);
  });
  it.each(['both', 'id', 'secret'])('rejects missing credentials: %s', async missing => {
    if (missing === 'id') fake.tables.platform_config.push({ key: 'tropipay_client_secret', value: 'test-secret' });
    if (missing === 'secret') fake.tables.platform_config.push({ key: 'tropipay_client_id', value: 'test-id' });
    await rejected(await call(), 503, 'not_configured');
  });
  it('enforces the IP request limit', async () => {
    fake.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 60000 });
    await rejected(await call(), 429, 'rate_limited');
    expect(fake.rateLimit).toHaveBeenCalledWith('create-ride-payment-link:192.0.2.1', 5, 60000);
    expect(fake.getUser).not.toHaveBeenCalled();
  });
  it.each(['customer', 'admin', 'super_admin'])('allows %s and creates the ride owner payment link', async role => {
    fake.tables.users[0].role = role;
    if (role !== 'customer') fake.tables.rides[0].customer_id = 'other';
    fake.tables.platform_config.push({ key: 'tropipay_client_id', value: 'test-id' }, { key: 'tropipay_client_secret', value: 'test-secret' });
    fake.net.mockImplementation(async (input: unknown) => {
      if (String(input) === 'https://tropipay-dev.herokuapp.com/api/v2/access/token') return Response.json({ access_token: 'test-access' });
      if (String(input) === 'https://tropipay-dev.herokuapp.com/api/v2/paymentcards') return Response.json({ id: 'card-1', shortUrl: 'https://pay.example.test/card-1' });
      fake.unexpected.push(`fetch: ${String(input)}`);
      throw new Error(`Unexpected fetch: ${String(input)}`);
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, paymentUrl: 'https://pay.example.test/card-1', shortUrl: 'https://pay.example.test/card-1', intentId: 'intent-1', amountCup: 10000, amountUsd: 20 });
    expect(inserts()).toEqual([{ table: 'payment_intents', op: 'insert', filters: [], values: {
      user_id: role === 'customer' ? 'caller' : 'other', amount_cup: 10000, amount_usd: 20, exchange_rate: 500, status: 'created', tropipay_reference: 'tg-ride-ride-1', intent_type: 'ride_payment', ride_id: 'ride-1',
    } }]);
    expect(fake.net).toHaveBeenCalledTimes(2);
    const [tokenUrl, tokenOptions] = fake.net.mock.calls[0];
    expect(tokenUrl).toBe('https://tropipay-dev.herokuapp.com/api/v2/access/token');
    expect(JSON.parse(tokenOptions.body)).toEqual({ grant_type: 'client_credentials', client_id: 'test-id', client_secret: 'test-secret' });
    const [cardUrl, cardOptions] = fake.net.mock.calls[1];
    expect(cardUrl).toBe('https://tropipay-dev.herokuapp.com/api/v2/paymentcards');
    expect(cardOptions.headers.Authorization).toBe('Bearer test-access');
    expect(JSON.parse(cardOptions.body)).toMatchObject({ amount: 2000, currency: 'USD', reference: 'tg-ride-ride-1', singleUse: true });
    expect(fake.tables.rides[0].payment_intent_id).toBe('intent-1');
    expect(fake.tables.payment_intents[0]).toMatchObject({ status: 'pending', tropipay_id: 'card-1', payment_url: 'https://pay.example.test/card-1' });
  });
});
