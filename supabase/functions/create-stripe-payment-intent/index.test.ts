import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Execute Deno.serve with real shared helpers; only external boundaries are replaced.
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as { table: string; op: string; values: Row; filters: [string, unknown][] }[],
  reads: [] as string[],
  unexpected: [] as string[],
  configError: false,
  user: { id: 'caller', email: 'caller@example.test' } as Row | null,
  authError: null as { message: string } | null,
  velocity: { allowed: true, reason: '' },
  recipient: { id: 'recipient', full_name: 'Test Recipient' } as Row | null,
  recipientError: false,
  rpc: vi.fn(),
  getUser: vi.fn(),
  rateLimit: vi.fn(),
  checkout: vi.fn(),
  stripe: vi.fn(),
  net: vi.fn(),
}));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: fake.rateLimit,
  rateLimitResponse: (ms: number) => new Response(JSON.stringify({ error: 'rate_limited' }), {
    status: 429, headers: { 'Retry-After': String(ms / 1000) },
  }),
}));
vi.mock('https://esm.sh/stripe@17.5.0?target=deno', () => {
  class Stripe {
    static createFetchHttpClient() { return {}; }
    constructor(...args: unknown[]) { fake.stripe(...args); }
    checkout = { sessions: { create: fake.checkout } };
  }
  return { default: Stripe };
});
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: { getUser: fake.getUser },
    rpc: fake.rpc,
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
        if (table === 'platform_config' && filters.some(([k, v]) => k === 'key' && v === 'stripe_enabled') && fake.configError) {
          return { data: null, error: { message: 'test database unavailable' } };
        }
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
        select: () => q,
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
  STRIPE_SECRET_KEY: 'sk_test_NOT_A_CREDENTIAL',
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
  fake.configError = false;
  fake.user = { id: 'caller', email: 'caller@example.test' }; fake.authError = null;
  fake.velocity = { allowed: true, reason: '' };
  fake.recipient = { id: 'recipient', full_name: 'Test Recipient' }; fake.recipientError = false;
  fake.getUser.mockImplementation(async () => ({ data: { user: fake.user }, error: fake.authError }));
  fake.rateLimit.mockResolvedValue({ allowed: true, remaining: 4, retryAfterMs: 0 });
  fake.checkout.mockResolvedValue({ id: 'cs_test_session', url: 'https://checkout.stripe.test/session' });
  fake.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'check_topup_velocity') return { data: fake.velocity, error: null };
    if (fn === '_recharge_shortfall') return { data: 0, error: null };
    if (fn === 'find_recipient_for_recharge') return { data: fake.recipient ? [fake.recipient] : [], error: fake.recipientError ? { message: 'lookup failed' } : null };
    fake.unexpected.push(`rpc: ${fn}`);
    throw new Error(`Unexpected RPC: ${fn}`);
  });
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

const call = (body: Row = {}, auth: string | null = 'Bearer test-token', headers: Record<string, string> = {}) => handler(new Request('https://example.supabase.co/functions/v1/create-stripe-payment-intent', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '192.0.2.1', ...(auth ? { Authorization: auth } : {}), ...headers },
  body: JSON.stringify({ user_id: 'caller', amount_usd: 20, ...body }),
}));
const flag = (value: unknown) => { fake.tables.platform_config[0].value = value; };

describe('create-stripe-payment-intent handler', () => {
  it.each(['missing', 'error', 'false', 'string false', 'truthy'])('fails closed with %s Stripe config before any write or provider call', async kind => {
    if (kind === 'missing') fake.tables.platform_config.shift();
    if (kind === 'error') fake.configError = true;
    if (kind === 'false') flag(false);
    if (kind === 'string false') flag('false');
    if (kind === 'truthy') flag(1);
    await rejected(await call(), 503, 'stripe_disabled');
    expect(fake.stripe).not.toHaveBeenCalled();
    expect(fake.rpc).not.toHaveBeenCalled();
    expect(fake.getUser).toHaveBeenCalledWith('test-token');
    expect(fake.reads).toContain('users');
  });
  it.each([false, true])('checks the session when Stripe flag is %s', async enabled => {
    flag(enabled);
    await rejected(await call({}, null), 401, 'missing_auth');
    expect(fake.reads).not.toContain('platform_config');
  });
  it.each(['missing user', 'auth error'])('rejects an invalid session: %s', async kind => {
    if (kind === 'missing user') fake.user = null;
    if (kind === 'auth error') fake.authError = { message: 'expired' };
    await rejected(await call(), 401, 'invalid_token');
  });
  it('checks ownership before disabled Stripe', async () => {
    flag(false);
    await rejected(await call({ user_id: 'other' }), 403, 'forbidden');
    expect(fake.reads).not.toContain('platform_config');
  });
  it('rejects another user with Stripe enabled', async () => {
    await rejected(await call({ user_id: 'other' }), 403, 'forbidden');
  });
  it.each(['admin', 'super_admin'])('allows %s to recharge another user', async role => {
    fake.tables.users[0].role = role;
    expect((await call({ user_id: 'other' })).status).toBe(200);
    expect(inserts()[0].values.user_id).toBe('other');
  });
  it.each([[19.99, 'amount_too_low'], [500.01, 'amount_too_high']] as const)('rejects amount %s', async (amount_usd, error) => {
    await rejected(await call({ amount_usd }), 400, error);
  });
  it('rejects stale FX', async () => {
    fake.tables.exchange_rates[0].fetched_at = new Date(Date.now() - 25 * 3600000).toISOString();
    await rejected(await call(), 503, 'fx_unavailable');
  });
  it.each(['missing', 'pending', 'unmanaged'])('rejects a %s corporate account', async kind => {
    if (kind !== 'missing') fake.tables.corporate_accounts.push({ id: '00000000-0000-4000-8000-000000000001', status: kind === 'pending' ? 'pending' : 'approved', created_by: kind === 'pending' ? 'caller' : 'other' });
    await rejected(await call({ corporate_account_id: '00000000-0000-4000-8000-000000000001', amount_usd: 100 }), kind === 'missing' ? 404 : 403, 'corporate_account_not_allowed');
  });
  it.each([[99.99, 'amount_too_low'], [10000.01, 'amount_too_high']] as const)('enforces corporate amount %s', async (amount_usd, error) => {
    fake.tables.corporate_accounts.push({ id: '00000000-0000-4000-8000-000000000001', status: 'approved', created_by: 'caller' });
    await rejected(await call({ corporate_account_id: '00000000-0000-4000-8000-000000000001', amount_usd }), 400, error);
  });
  it('rejects a velocity limit', async () => {
    fake.velocity = { allowed: false, reason: 'daily_limit' };
    await rejected(await call(), 429, 'velocity_limit');
    expect(fake.rpc).toHaveBeenCalledWith('check_topup_velocity', { p_user_id: 'caller', p_amount_usd: 20 });
  });
  it.each(['https://evil.example/', 'https://tricigo.com.evil.example/', 'tricigo://wallet'])('rejects return URL %s', async return_url_base => {
    await rejected(await call({ return_url_base }), 400, 'invalid_return_url');
  });
  it('rejects an oversized body', async () => {
    await rejected(await call({}, 'Bearer test-token', { 'content-length': '1048577' }), 413, 'payload_too_large');
    expect(fake.rateLimit).not.toHaveBeenCalled();
  });
  it('rejects a sanctioned payer region', async () => {
    await rejected(await call({}, 'Bearer test-token', { 'cf-ipcountry': 'cu' }), 451, 'region_unsupported');
  });
  it('enforces the IP request limit', async () => {
    fake.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 60000 });
    await rejected(await call(), 429, 'rate_limited');
    expect(fake.rateLimit).toHaveBeenCalledWith('create-stripe-pi:192.0.2.1', 5, 60000);
    expect(fake.getUser).not.toHaveBeenCalled();
  });
  // TG-493: what is left to cover of a recharge that was returned after the person spent it.
  describe('with an earlier recharge left to cover', () => {
    let owed: unknown;
    let failure: { code?: string; message: string } | null;
    beforeEach(() => {
      owed = 3000; failure = null;
      fake.rpc.mockImplementation(async (name: string) => {
        if (name === 'check_topup_velocity') return { data: { allowed: true }, error: null };
        if (name === '_recharge_shortfall') return { data: failure ? null : owed, error: failure };
        throw new Error(`Unexpected RPC: ${name}`);
      });
    });
    const inserted = () => inserts()[0]?.values;

    const SAID = { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 };
    it.each([
      undefined, null, 3000, {}, { ...SAID, owed_cup: 2999 }, { ...SAID, covers_cup: 2999, arrives_cup: 7001 }, { ...SAID, arrives_cup: 6999 },
      { ...SAID, owed_cup: '3000' },
    ])('does not open the payment when the app said %j: it answers with the numbers', async shortfall => {
      const res = await call({ shortfall });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ ok: false, error: 'recharge_shortfall', shortfall: SAID, exchange_rate: 500, detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.' });
      expect(inserted()).toBeUndefined();
      expect(fake.checkout).not.toHaveBeenCalled();
      expect(fake.rpc).toHaveBeenCalledWith('_recharge_shortfall', { p_user_id: 'caller' });
    });
    it('opens it when the app said them, and writes down what it covers', async () => {
      const res = await call({ shortfall: SAID });
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ amountCupCredited: 10000, recoversCup: 3000 });
      expect(inserted()).toMatchObject({ amount_cup: 10000, recovers_cup: 3000 });
    });
    it('covers up to the whole recharge', async () => {
      owed = 25000;
      const res = await call({ shortfall: { owed_cup: 25000, covers_cup: 10000, arrives_cup: 0 } });
      expect(await res.json()).toMatchObject({ recoversCup: 10000 });
      expect(inserted()).toMatchObject({ recovers_cup: 10000 });
    });
    it('does not open it when the rate changed after the app said them: more would come out than what was read', async () => {
      owed = 25000;
      // What the screen said at 490. The payment is created at 500.
      const res = await call({ shortfall: { owed_cup: 25000, covers_cup: 9800, arrives_cup: 0 } });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ shortfall: { owed_cup: 25000, covers_cup: 10000, arrives_cup: 0 }, exchange_rate: 500 });
      expect(inserted()).toBeUndefined();
    });
    // Another recharge has just covered it and the dollar fell: nothing comes out of this one, and less arrives than what they read.
    it('asks again when nothing is owed any more and less arrives than the app said', async () => {
      owed = 0;
      const res = await call({ shortfall: { owed_cup: 100, covers_cup: 100, arrives_cup: 10400 } });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'recharge_shortfall', shortfall: { owed_cup: 0, covers_cup: 0, arrives_cup: 10000 }, exchange_rate: 500 });
      expect(fake.writes).toEqual([]);
      expect(fake.checkout).not.toHaveBeenCalled();
    });
    it.each([[{ owed_cup: 0, covers_cup: 0, arrives_cup: 10000 }], [{ owed_cup: 100, covers_cup: 100, arrives_cup: 9900 }]])('and opens it when at least that arrives: %j', async shortfall => {
      owed = 0;
      expect((await call({ shortfall })).status).toBe(200);
      expect(inserts()[0].values.recovers_cup).toBeUndefined();
    });
    it.each([
      ['nothing is owed', () => { owed = 0; }],
      ['00860 is not applied', () => { failure = { code: 'PGRST202', message: 'no such function' }; }],
      ['it cannot be read', () => { failure = { code: '57014', message: 'timeout' }; }],
    ])('recharges as always when %s', async (_label, given) => {
      given();
      const res = await call({ shortfall: SAID });
      expect(res.status).toBe(200);
      expect(await res.json()).not.toHaveProperty('recoversCup');
      expect(inserted()).not.toHaveProperty('recovers_cup');
    });
    it.each(['tricicoin', 'driver_quota'])('does not ask for a %s recharge', async recharge_type => {
      expect((await call({ recharge_type })).status).toBe(200);
      expect(fake.rpc).not.toHaveBeenCalledWith('_recharge_shortfall', expect.anything());
    });
    it('does not ask when somebody else pays, nor for a company', async () => {
      fake.tables.users[0].role = 'admin';
      expect((await call({ user_id: 'other-user' })).status).toBe(200);
      fake.tables.corporate_accounts.push({ id: '00000000-0000-4000-8000-000000000001', status: 'approved', created_by: 'caller' });
      expect((await call({ corporate_account_id: '00000000-0000-4000-8000-000000000001', amount_usd: 100 })).status).toBe(200);
      expect(fake.rpc).not.toHaveBeenCalledWith('_recharge_shortfall', expect.anything());
    });
  });
  it.each([true, 'true'])('creates the exact intent and checkout when flag is %s', async value => {
    flag(value);
    const res = await call({ return_url_base: 'https://tricigo.com/wallet?source=app' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, provider: 'stripe', intentId: 'intent-1', amountUsdRequested: 20, feeUsd: 0.6, chargeUsd: 20.6, amountCupCredited: 10000, exchangeRate: 500, redirectUrl: 'https://checkout.stripe.test/session' });
    expect(inserts()).toEqual([{ table: 'payment_intents', op: 'insert', filters: [], values: {
      user_id: 'caller', amount_usd: 20, amount_cup: 10000, exchange_rate: 500, fee_usd: 0.6,
      status: 'created', payment_provider: 'stripe', intent_type: 'recharge', recharge_type: 'customer', client_ip: '192.0.2.1',
    } }]);
    expect(fake.checkout).toHaveBeenCalledExactlyOnceWith({
      mode: 'payment', client_reference_id: 'intent-1', customer_email: 'caller@example.test',
      success_url: 'https://tricigo.com/wallet?source=app&intent=intent-1&status=ok', cancel_url: 'https://tricigo.com/wallet?source=app&intent=intent-1&status=cancel',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 2060, product_data: { name: 'TriciGo — recarga de billetera' } } }],
      payment_intent_data: { metadata: { tricigo_intent_id: 'intent-1' } }, metadata: { tricigo_intent_id: 'intent-1' },
    });
    expect(fake.tables.payment_intents[0]).toMatchObject({ status: 'pending', stripe_payment_intent_id: 'cs_test_session' });
  });
});
