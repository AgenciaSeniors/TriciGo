import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient, type Query, type Row } from '../_shared/__tests__/fake-supabase';

// Real handler and shared money/access guards; only remote Supabase and the limiter are replaced.
const db = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, queries: [] as Query[],
  getUser: vi.fn(), rpc: vi.fn(), upload: vi.fn(),
}));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: (ms: number) => new Response(JSON.stringify({ error: 'Too many requests. Try again later.', retryAfterSec: Math.ceil(ms / 1000) }), { status: 429 }),
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => fakeClient(db) }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

const USER = 'user-1';
const CORP = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-04T12:00:00Z');
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
  NETOPIA_SANDBOX_API_KEY: 'test-api-key',
};
let handler: (req: Request) => Promise<Response>;
const unexpected: string[] = [];
let providerPayment: Row;
const net = vi.fn(async (input: unknown, _init?: RequestInit) => {
  const url = String(input);
  if (url !== 'https://secure.sandbox.netopia-payments.com/payment/card/start') {
    unexpected.push(url);
    throw new Error(`Unexpected fetch: ${url}`);
  }
  return Response.json({ payment: providerPayment });
});
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', net);
  await import('./index.ts');
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db.queries = [];
  db.tables = {
    users: [{ id: USER, role: 'customer', full_name: 'Ana Test', email: 'ana@example.com', phone: '+5355550101' }],
    platform_config: [
      { key: 'netopia_enabled', value: true }, { key: 'netopia_environment', value: 'sandbox' },
      { key: 'netopia_sandbox_signature', value: 'TEST-POS' }, { key: 'exchange_rate_max_age_hours', value: 2 },
    ],
    exchange_rates: [{ is_current: true, usd_cup_rate: 400, fetched_at: '2026-12-04T11:00:00Z' }],
    payment_intents: [], corporate_accounts: [], corporate_employees: [],
  };
  db.getUser.mockReset().mockResolvedValue({ data: { user: { id: USER } }, error: null });
  db.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name !== 'check_topup_velocity') throw new Error(`Unexpected RPC: ${name}`);
    return { data: { allowed: true }, error: null };
  });
  limiter.rateLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  providerPayment = { ntpID: 'ntp-test-1', paymentURL: 'https://checkout.example/pay', status: 1 };
  net.mockClear();
  unexpected.length = 0;
});
afterEach(() => { vi.useRealTimers(); expect(unexpected).toEqual([]); });

function call(body: Row = {}, headers: Record<string, string> = { Authorization: 'Bearer test-token' }) {
  return handler(new Request('https://example.supabase.co/functions/v1/create-netopia-payment-intent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7, 192.0.2.1', ...headers },
    body: JSON.stringify({ user_id: USER, amount_usd: 25, ...body }),
  }));
}
async function rejected(status: number, error: string, body: Row = {}, headers?: Record<string, string>) {
  const res = await call(body, headers);
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error });
  expect(db.tables.payment_intents).toEqual([]);
  expect(net).not.toHaveBeenCalled();
}

describe('create-netopia-payment-intent handler', () => {
  it('requires a session before creating an intent', async () => {
    await rejected(401, 'Missing authorization header', {}, {});
    expect(db.getUser).not.toHaveBeenCalled();
  });
  it('rejects an invalid session', async () => {
    db.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'invalid' } });
    await rejected(401, 'Invalid or expired token');
    expect(db.getUser).toHaveBeenCalledWith('test-token');
  });
  it('rejects another account for a non-admin', async () => {
    await rejected(403, 'Forbidden: can only create PI for your own account', { user_id: 'other-user' });
  });
  it.each(['admin', 'super_admin'])('allows %s to fund another account', async role => {
    db.tables.users[0].role = role;
    const res = await call({ user_id: 'other-user' });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(db.tables.payment_intents[0].user_id).toBe('other-user');
  });
  it.each([[19.99, 'amount_too_low'], [500.01, 'amount_too_high']] as const)('rejects amount %s', async (amount, error) => {
    await rejected(400, error, { amount_usd: amount });
  });
  it('rejects FX older than the configured freshness window', async () => {
    db.tables.exchange_rates[0].fetched_at = '2026-12-04T09:00:00Z';
    await rejected(503, 'fx_unavailable');
  });
  it('rejects disabled NETOPIA', async () => {
    db.tables.platform_config[0].value = false;
    await rejected(503, 'netopia_disabled');
  });
  it.each([
    ['missing', null, [], 404, 'not_found'],
    ['pending owner', { status: 'pending', created_by: USER }, [], 403, 'not_approved'],
    ['unmanaged approved', { status: 'approved', created_by: 'other-user' }, [], 403, 'forbidden'],
    ['inactive admin', { status: 'approved', created_by: 'other-user' }, [{ role: 'admin', is_active: false }], 403, 'forbidden'],
    ['ordinary employee', { status: 'approved', created_by: 'other-user' }, [{ role: 'employee', is_active: true }], 403, 'forbidden'],
  ] as const)('rejects corporate account: %s', async (_label, account, employees, status, reason) => {
    db.tables.corporate_accounts = account ? [{ id: CORP, ...account }] : [];
    db.tables.corporate_employees = employees.map(row => ({ id: 'membership-1', corporate_account_id: CORP, user_id: USER, ...row }));
    const res = await call({ corporate_account_id: CORP, amount_usd: 100 });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ ok: false, error: 'corporate_account_not_allowed', reason });
    expect(db.tables.payment_intents).toEqual([]);
    expect(net).not.toHaveBeenCalled();
  });
  it.each(['owner', 'active admin'])('allows an approved corporate %s', async mode => {
    db.tables.corporate_accounts = [{ id: CORP, status: 'approved', created_by: mode === 'owner' ? USER : 'other-user' }];
    db.tables.corporate_employees = mode === 'owner' ? [] : [{ id: 'member-1', corporate_account_id: CORP, user_id: USER, role: 'admin', is_active: true }];
    const res = await call({ corporate_account_id: CORP, amount_usd: 1000 });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
    expect(db.tables.payment_intents[0]).toMatchObject({ corporate_account_id: CORP, user_id: USER, amount_usd: 1000 });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it.each([[99.99, 'amount_too_low'], [10000.01, 'amount_too_high']] as const)('enforces corporate amount %s', async (amount, error) => {
    db.tables.corporate_accounts = [{ id: CORP, status: 'approved', created_by: USER }];
    await rejected(400, error, { corporate_account_id: CORP, amount_usd: amount });
  });
  it('rejects the top-up velocity limit', async () => {
    db.rpc.mockResolvedValue({ data: { allowed: false, reason: 'daily_limit' }, error: null });
    await rejected(429, 'velocity_limit');
    expect(db.rpc).toHaveBeenCalledWith('check_topup_velocity', { p_user_id: USER, p_amount_usd: 25 });
  });
  it('enforces the per-IP rate limit', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 30000 });
    await rejected(429, 'Too many requests. Try again later.');
    expect(limiter.rateLimit).toHaveBeenCalledWith('create-netopia-pi:203.0.113.7', 5, 60000);
    expect(db.getUser).not.toHaveBeenCalled();
  });
  it.each(['https://attacker.example/return', 'https://tricigo.com.attacker.example/return'])('rejects return URL %s', async return_url_base => {
    await rejected(400, 'invalid_return_url', { return_url_base });
  });
  it.each(['customer', 'tricicoin', 'driver_quota'])('persists the %s recharge and sends the additive fee to NETOPIA', async recharge_type => {
    const res = await call({ recharge_type, device_fingerprint: 'test-device', return_url_base: 'tricigo://wallet?source=test' });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, intentId: 'payment_intents-1', amountUsdRequested: 25, feeUsd: 0.75, chargeUsd: 25.75, amountCupCredited: 10000, exchangeRate: 400, redirectUrl: 'https://checkout.example/pay' });
    expect(db.queries.find(q => q.table === 'payment_intents' && q.op === 'insert')?.values).toEqual({
      user_id: USER, amount_usd: 25, amount_cup: 10000, exchange_rate: 400, fee_usd: 0.75,
      status: 'created', payment_provider: 'netopia', intent_type: 'recharge', recharge_type,
    });
    expect(db.queries.filter(q => q.table === 'payment_intents' && q.op === 'update')).toEqual([
      expect.objectContaining({ values: { client_ip: '203.0.113.7', user_agent: null, device_fingerprint: 'test-device' }, filters: [['id', 'payment_intents-1']] }),
      expect.objectContaining({ values: { stripe_payment_intent_id: 'ntp-test-1', status: 'pending', updated_at: NOW.toISOString() }, filters: [['id', 'payment_intents-1']] }),
    ]);
    expect(net).toHaveBeenCalledTimes(1);
    const init = net.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'test-api-key', 'Content-Type': 'application/json' });
    const billing = { email: 'ana@example.com', phone: '+5355550101', firstName: 'Ana', lastName: 'Test', city: 'București', country: 642, countryName: 'Romania', state: 'București', postalCode: '010000', details: 'TriciGo wallet recharge' };
    expect(JSON.parse(String(init.body))).toEqual({
      config: { notifyUrl: 'https://example.supabase.co/functions/v1/process-netopia-webhook', redirectUrl: 'tricigo://wallet?source=test&intent=payment_intents-1', language: 'es' },
      payment: { options: { installments: 0, bonus: 0 }, instrument: { type: 'card' }, data: {} },
      order: { posSignature: 'TEST-POS', dateTime: NOW.toISOString(), description: 'TriciGo wallet recharge payment_', orderID: 'payment_intents-1', amount: 25.75, currency: 'USD', billing, shipping: billing,
        products: [{ name: 'TriciGo wallet recharge', code: 'WALLET_RECHARGE', category: 'service', price: 25.75, vat: 0 }], data: { tricigo_intent_id: 'payment_intents-1' } },
    });
  });
  it('returns 502 without a payment link when NETOPIA omits ntpID', async () => {
    delete providerPayment.ntpID;
    const res = await call();
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, error: 'netopia_error' });
    expect(body).not.toHaveProperty('redirectUrl');
    expect(JSON.stringify(body)).not.toContain('https://checkout.example/pay');
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'ntpid_not_stored: NETOPIA did not return an ntpID' });
  });
});
