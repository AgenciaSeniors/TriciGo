import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient, type Query, type Row } from '../_shared/__tests__/fake-supabase';

// No session is required: the authoritative recipient is resolved by the real handler.
const db = vi.hoisted(() => ({ unreadable: undefined as string | undefined, tables: {} as Record<string, Row[]>, queries: [] as Query[], getUser: vi.fn(), rpc: vi.fn(), upload: vi.fn() }));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: (ms: number) => new Response(JSON.stringify({ error: 'Too many requests. Try again later.', retryAfterSec: Math.ceil(ms / 1000) }), { status: 429 }),
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => fakeClient(db) }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);
const NOW = new Date('2026-12-04T12:00:00Z');
const RECIPIENT = 'recipient-1';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }), NETOPIA_SANDBOX_API_KEY: 'test-api-key',
};
let handler: (req: Request) => Promise<Response>;
const unexpected: string[] = [];
const net = vi.fn(async (input: unknown, _init?: RequestInit) => {
  const url = String(input);
  if (url !== 'https://secure.sandbox.netopia-payments.com/payment/card/start') {
    unexpected.push(url); throw new Error(`Unexpected fetch: ${url}`);
  }
  return Response.json({ payment: { ntpID: 'ntp-test-1', paymentURL: 'https://checkout.example/pay', status: 1 } });
});
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', net);
  await import('./index.ts');
});
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  db.queries = []; db.unreadable = undefined;
  db.tables = {
    users: [{ id: RECIPIENT, role: 'customer' }],
    wallet_accounts: [
      { user_id: RECIPIENT, account_type: 'customer_cash', is_frozen: false },
      { user_id: RECIPIENT, account_type: 'tricicoin', is_frozen: false },
    ],
    exchange_rates: [{ is_current: true, usd_cup_rate: 400, fetched_at: '2026-12-04T11:00:00Z' }],
    platform_config: [{ key: 'netopia_enabled', value: true }, { key: 'netopia_environment', value: 'sandbox' }, { key: 'netopia_sandbox_signature', value: 'TEST-POS' }, { key: 'exchange_rate_max_age_hours', value: 2 }],
    payment_intents: [],
  };
  db.getUser.mockReset();
  db.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name !== 'find_recipient_for_recharge') throw new Error(`Unexpected RPC: ${name}`);
    return { data: [{ id: RECIPIENT, full_name: 'Ana Private Surname' }], error: null };
  });
  limiter.rateLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  net.mockClear(); unexpected.length = 0;
});
afterEach(() => { vi.useRealTimers(); expect(unexpected).toEqual([]); });
function call(body: Row = {}, headers: Record<string, string> = {}) {
  return handler(new Request('https://example.supabase.co/functions/v1/create-netopia-recharge-intent', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7, 192.0.2.1', ...headers },
    body: JSON.stringify({ phone: '+5355550101', amount_usd: 25, payer_name: 'Test Payer', payer_email: 'payer@example.com', ...body }),
  }));
}
async function rejected(status: number, error: string, body: Row = {}, headers?: Record<string, string>) {
  const res = await call(body, headers);
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject({ error });
  expect(db.tables.payment_intents).toEqual([]);
  expect(net).not.toHaveBeenCalled();
}
describe('create-netopia-recharge-intent handler', () => {
  it('rejects an unknown recipient', async () => {
    db.rpc.mockResolvedValue({ data: [], error: null });
    await rejected(404, 'recipient_not_found');
  });
  it.each(['customer', 'driver'])('rejects a frozen %s wallet', async role => {
    db.tables.users[0].role = role;
    db.tables.wallet_accounts.find(row => row.account_type === (role === 'driver' ? 'tricicoin' : 'customer_cash'))!.is_frozen = true;
    await rejected(409, 'recipient_wallet_frozen');
  });
  // Cross-review of TG-470, R1-01 and R1-02: with no answer the payment went on, to the wallet of a passenger or to a
  // frozen one.
  it.each([['the role', 'users'], ['the wallet', 'wallet_accounts']])('charges nothing when %s of the recipient cannot be read', async (_what, table) => {
    db.tables.users[0].role = 'driver';
    db.unreadable = table;
    await rejected(503, 'recipient_unavailable');
  });
  it('charges nothing to an account with no role', async () => {
    db.tables.users = [];
    await rejected(503, 'recipient_unavailable');
  });
  it('a driver whose wallet does not exist yet gets it with this recharge', async () => {
    db.tables.users[0].role = 'driver';
    db.tables.wallet_accounts = [];
    expect((await call()).status).toBe(200);
    expect(db.queries.find(q => q.table === 'payment_intents' && q.op === 'insert')?.values).toMatchObject({ user_id: RECIPIENT, recharge_type: 'tricicoin' });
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
  it('rejects an oversized payload before querying', async () => {
    await rejected(413, 'payload_too_large', {}, { 'content-length': '1048577' });
    expect(db.rpc).not.toHaveBeenCalled();
    expect(limiter.rateLimit).not.toHaveBeenCalled();
  });
  it('enforces the per-IP rate limit before resolving a phone', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 30000 });
    await rejected(429, 'Too many requests. Try again later.');
    expect(limiter.rateLimit).toHaveBeenCalledWith('create-netopia-recharge:203.0.113.7', 5, 60000);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it.each([
    ['driver', 'tricicoin', 'tricicoin'], ['customer', 'customer', 'customer_cash'], ['admin', 'customer', 'customer_cash'],
  ])('routes %s to the server-resolved recipient and %s recharge', async (role, rechargeType, walletType) => {
    db.tables.users[0].role = role;
    // Freeze the OTHER wallet: the handler must check the wallet it will credit.
    db.tables.wallet_accounts.find(row => row.account_type !== walletType)!.is_frozen = true;
    const res = await call({ user_id: 'forged-user', recipient_id: 'forged-user', recharge_type: 'forged-type' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, provider: 'netopia', intentId: 'payment_intents-1', amountUsdRequested: 25, feeUsd: 0.75, chargeUsd: 25.75, amountCupCredited: 10000, exchangeRate: 400, redirectUrl: 'https://checkout.example/pay' });
    expect(db.getUser).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledWith('find_recipient_for_recharge', { p_phone: '+5355550101' });
    expect(db.queries.find(q => q.table === 'wallet_accounts')?.filters).toEqual([['user_id', RECIPIENT], ['account_type', walletType]]);
    expect(db.queries.find(q => q.table === 'payment_intents' && q.op === 'insert')?.values).toEqual({
      user_id: RECIPIENT, amount_usd: 25, amount_cup: 10000, exchange_rate: 400, fee_usd: 0.75,
      status: 'created', payment_provider: 'netopia', intent_type: 'recharge', recharge_type: rechargeType, client_ip: '203.0.113.7',
      metadata: { source: 'diaspora', payer_name: 'Test Payer', payer_email: 'payer@example.com', recipient_phone_masked: '***0101' },
    });
    expect(db.queries.find(q => q.table === 'payment_intents' && q.op === 'update')).toMatchObject({
      values: { stripe_payment_intent_id: 'ntp-test-1', status: 'pending', updated_at: NOW.toISOString() }, filters: [['id', 'payment_intents-1']],
    });
    expect(net).toHaveBeenCalledTimes(1);
    const init = net.mock.calls[0][1]!;
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'test-api-key', 'Content-Type': 'application/json' });
    const billing = { email: 'payer@example.com', phone: '+40000000000', firstName: 'TriciGo', lastName: 'Recarga', city: 'București', country: 642, countryName: 'Romania', state: 'București', postalCode: '010000', details: 'TriciGo wallet recharge' };
    expect(JSON.parse(String(init.body))).toEqual({
      config: { notifyUrl: 'https://example.supabase.co/functions/v1/process-netopia-webhook', redirectUrl: 'https://tricigo.com/recargar?status=processing&intent=payment_intents-1', language: 'es' },
      payment: { options: { installments: 0, bonus: 0 }, instrument: { type: 'card' }, data: {} },
      order: { posSignature: 'TEST-POS', dateTime: NOW.toISOString(), description: 'TriciGo wallet recharge payment_', orderID: 'payment_intents-1', amount: 25.75, currency: 'USD', billing, shipping: billing,
        products: [{ name: 'TriciGo wallet recharge', code: 'WALLET_RECHARGE', category: 'service', price: 25.75, vat: 0 }], data: { tricigo_intent_id: 'payment_intents-1' } },
    });
    expect(String(init.body)).not.toContain('Ana Private Surname');
  });
});
