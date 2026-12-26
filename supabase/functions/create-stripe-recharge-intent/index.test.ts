import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Execute Deno.serve with real shared helpers; only external boundaries are replaced.
type Row = Record<string, unknown>;
const fake = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>,
  writes: [] as { table: string; op: string; values: Row; filters: [string, unknown][] }[],
  reads: [] as string[],
  unexpected: [] as string[],
  configError: false,
  unreadable: undefined as string | undefined,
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
        if (op === 'select' && fake.unreadable === table) return { data: null, error: { message: 'canceling statement due to statement timeout' } };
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
  fake.configError = false; fake.unreadable = undefined;
  fake.user = { id: 'caller', email: 'caller@example.test' }; fake.authError = null;
  fake.velocity = { allowed: true, reason: '' };
  fake.recipient = { id: 'recipient', full_name: 'Test Recipient' }; fake.recipientError = false;
  fake.getUser.mockImplementation(async () => ({ data: { user: fake.user }, error: fake.authError }));
  fake.rateLimit.mockResolvedValue({ allowed: true, remaining: 4, retryAfterMs: 0 });
  fake.checkout.mockResolvedValue({ id: 'cs_test_session', url: 'https://checkout.stripe.test/session' });
  fake.rpc.mockImplementation(async (fn: string) => {
    if (fn === 'check_topup_velocity') return { data: fake.velocity, error: null };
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

const call = (body: Row = {}, headers: Record<string, string> = {}) => handler(new Request('https://example.supabase.co/functions/v1/create-stripe-recharge-intent', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '192.0.2.1', ...headers },
  body: JSON.stringify({ phone: '+5355500000', amount_usd: 20, payer_email: 'payer@example.test', payer_name: 'Test Payer', ...body }),
}));
describe('create-stripe-recharge-intent handler', () => {
  it.each(['false', 'missing', 'error'])('rejects %s Stripe config', async kind => {
    if (kind === 'false') fake.tables.platform_config[0].value = false;
    if (kind === 'missing') fake.tables.platform_config.shift();
    if (kind === 'error') fake.configError = true;
    await rejected(await call(), 503, 'stripe_disabled');
    expect(fake.rpc).not.toHaveBeenCalled(); expect(fake.stripe).not.toHaveBeenCalled();
  });
  it.each(['missing', 'error'])('rejects a recipient lookup %s', async kind => {
    if (kind === 'missing') fake.recipient = null;
    if (kind === 'error') fake.recipientError = true;
    await rejected(await call(), 404, 'recipient_not_found');
  });
  it.each(['driver', 'customer'])('rejects the frozen %s wallet', async role => {
    fake.tables.users[1].role = role;
    fake.tables.wallet_accounts.push({ user_id: 'recipient', account_type: role === 'driver' ? 'tricicoin' : 'customer_cash', is_frozen: true });
    await rejected(await call(), 409, 'recipient_wallet_frozen');
  });
  // Cross-review of TG-470, R1-01 and R1-02: with no answer the payment went on, to the wallet of a passenger or to a
  // frozen one.
  it.each([['the role', 'users'], ['the wallet', 'wallet_accounts']])('charges nothing when %s of the recipient cannot be read', async (_what, table) => {
    fake.tables.users[1].role = 'driver';
    fake.unreadable = table;
    await rejected(await call(), 503, 'recipient_unavailable');
  });
  it('charges nothing to an account with no role', async () => {
    fake.tables.users.pop();
    await rejected(await call(), 503, 'recipient_unavailable');
  });
  it('a driver whose wallet does not exist yet gets it with this recharge', async () => {
    fake.tables.users[1].role = 'driver';
    fake.tables.wallet_accounts = [];
    expect((await call()).status).toBe(200);
    expect(inserts()[0]?.values).toMatchObject({ user_id: 'recipient', recharge_type: 'tricicoin' });
  });
  it.each([[19.99, 'amount_too_low'], [500.01, 'amount_too_high']] as const)('rejects amount %s', async (amount_usd, error) => {
    await rejected(await call({ amount_usd }), 400, error);
  });
  it.each(['stale', 'missing'])('rejects %s FX', async kind => {
    if (kind === 'stale') fake.tables.exchange_rates[0].fetched_at = new Date(Date.now() - 25 * 3600000).toISOString();
    if (kind === 'missing') fake.tables.exchange_rates = [];
    await rejected(await call(), 503, 'fx_unavailable');
  });
  it('rejects a sanctioned payer region', async () => {
    await rejected(await call({}, { 'cf-ipcountry': 'cu' }), 451, 'region_unsupported');
  });
  it('rejects a body over 1 MiB before counting the request or resolving a phone', async () => {
    await rejected(await call({}, { 'content-length': '1048577' }), 413, 'payload_too_large');
    expect(fake.rateLimit).not.toHaveBeenCalled();
    expect(fake.rpc).not.toHaveBeenCalled();
  });
  it('accepts a body of exactly 1 MiB as far as the size check goes', async () => {
    const res = await call({}, { 'content-length': '1048576' });
    expect(res.status).not.toBe(413);
  });
  it('enforces the IP request limit', async () => {
    fake.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 60000 });
    await rejected(await call(), 429, 'rate_limited');
    expect(fake.rateLimit).toHaveBeenCalledWith('create-stripe-recharge:192.0.2.1', 5, 60000);
    expect(fake.rpc).not.toHaveBeenCalled();
  });
  it.each(['driver', 'customer', 'admin'])('routes the %s wallet and ignores client recipient ids', async role => {
    fake.tables.users[1].role = role;
    // A frozen unrelated wallet must not prevent funding the server-resolved wallet.
    fake.tables.wallet_accounts.push({ user_id: 'recipient', account_type: role === 'driver' ? 'customer_cash' : 'tricicoin', is_frozen: true });
    const res = await call({ user_id: 'attacker', recipient_id: 'attacker', recharge_type: role === 'driver' ? 'customer' : 'tricicoin' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, provider: 'stripe', intentId: 'intent-1', amountUsdRequested: 20, feeUsd: 0.6, chargeUsd: 20.6, amountCupCredited: 10000, exchangeRate: 500, redirectUrl: 'https://checkout.stripe.test/session' });
    expect(fake.rpc).toHaveBeenCalledExactlyOnceWith('find_recipient_for_recharge', { p_phone: '+5355500000' });
    expect(inserts()).toEqual([{ table: 'payment_intents', op: 'insert', filters: [], values: {
      user_id: 'recipient', amount_usd: 20, amount_cup: 10000, exchange_rate: 500, fee_usd: 0.6,
      status: 'created', payment_provider: 'stripe', intent_type: 'recharge', recharge_type: role === 'driver' ? 'tricicoin' : 'customer', client_ip: '192.0.2.1',
      metadata: { source: 'diaspora', payer_name: 'Test Payer', payer_email: 'payer@example.test', recipient_phone_masked: '***0000' },
    } }]);
    expect(fake.checkout).toHaveBeenCalledExactlyOnceWith({
      mode: 'payment', client_reference_id: 'intent-1', customer_email: 'payer@example.test',
      success_url: 'https://tricigo.com/recargar?status=ok&intent=intent-1', cancel_url: 'https://tricigo.com/recargar?status=cancel&intent=intent-1',
      line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: 2060, product_data: { name: 'TriciGo — recarga para Test R.' } } }],
      payment_intent_data: { metadata: { tricigo_intent_id: 'intent-1' } }, metadata: { tricigo_intent_id: 'intent-1' },
    });
    expect(fake.tables.payment_intents[0]).toMatchObject({ status: 'pending', stripe_payment_intent_id: 'cs_test_session' });
    expect(fake.getUser).not.toHaveBeenCalled();
  });
});
