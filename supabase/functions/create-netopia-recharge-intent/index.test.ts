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
    body: JSON.stringify({ phone: '+5355550101', amount_usd: 25, payer_name: 'Test Payer', payer_email: 'payer@example.com', billing_country: 'ES', ...body }),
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
  // Anybody can call it: an object as a name reached NETOPIA as "[object Object]" (TG-491).
  it.each([{}, [], ['Ana', 'Díaz'], 123, true, null, undefined, ' ', '<>'])('refuses a payer_name that is not a name: %j', async payer_name => {
    await rejected(400, 'invalid_params', { payer_name });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it.each([{ phone: 5355550101 }, { phone: ['+5355550101'] }, { payer_email: ['payer@example.com'] }, { payer_email: undefined }])('refuses a phone or an email that is not a text: %j', async body => {
    await rejected(400, 'invalid_params', body);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('sends a name of one word or of several as it was written', async () => {
    for (const [payer_name, firstName, lastName] of [['Ana', 'Ana', ''], ['  Ana  María Díaz ', 'Ana', 'María Díaz']]) {
      net.mockClear();
      expect((await call({ payer_name })).status).toBe(200);
      expect(JSON.parse(String(net.mock.calls[0][1]!.body)).order.billing).toMatchObject({ firstName, lastName });
    }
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
    const billing = { email: 'payer@example.com', phone: '', firstName: 'Test', lastName: 'Payer', city: '', country: 724, countryName: 'Spain', state: '', postalCode: '', details: 'TriciGo wallet recharge' };
    expect(JSON.parse(String(init.body))).toEqual({
      config: { notifyUrl: 'https://example.supabase.co/functions/v1/process-netopia-webhook', redirectUrl: 'https://tricigo.com/recargar?status=processing&intent=payment_intents-1', language: 'es' },
      payment: { options: { installments: 0, bonus: 0 }, instrument: { type: 'card' }, data: {} },
      order: { posSignature: 'TEST-POS', dateTime: NOW.toISOString(), description: 'TriciGo wallet recharge payment_', orderID: 'payment_intents-1', amount: 25.75, currency: 'USD', billing, shipping: billing,
        products: [{ name: 'TriciGo wallet recharge', code: 'WALLET_RECHARGE', category: 'service', price: 25.75, vat: 0 }], data: { tricigo_intent_id: 'payment_intents-1' } },
    });
    expect(String(init.body)).not.toContain('Ana Private Surname');
    // Nor the recipient's phone as if it were the payer's.
    expect(String(init.body)).not.toContain('5355550101');
  });

  // NETOPIA's page stops to ask for a phone when none comes (sandbox, 2027-01-02).
  it('sends the phone the payer wrote to NETOPIA, and keeps it nowhere else', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect((await call({ payer_phone: '+1 (305) 555-0123' })).status).toBe(200);
    const { order } = JSON.parse(String(net.mock.calls[0][1]!.body));
    expect(order.billing.phone).toBe('+13055550123');
    expect(order.shipping).toEqual(order.billing);
    // The recipient can read the row of the payment.
    expect(JSON.stringify(db.queries)).not.toContain('3055550123');
    expect(JSON.stringify(logs.mock.calls)).not.toContain('3055550123');
    logs.mockRestore();
  });
  it('sends a Cuban landline', async () => {
    expect((await call({ payer_phone: '+53 7 555 0123' })).status).toBe(200);
    expect(JSON.parse(String(net.mock.calls[0][1]!.body)).order.billing.phone).toBe('+5375550123');
  });
  it.each([undefined, null, '', '3055550123', '+1305', '66123456', '+130555501234567', 'abc', 13055550123, ['+13055550123']])('goes on without a phone when the payer sent %j', async payer_phone => {
    expect((await call({ payer_phone })).status).toBe(200);
    expect(JSON.parse(String(net.mock.calls[0][1]!.body)).order.billing.phone).toBe('');
  });
  it.each([
    ['an error', () => Response.json({ error: { code: '99', message: 'Invalid phone +13055550123' } })],
    ['an error, written another way', () => Response.json({ error: { code: '99', message: 'Invalid phone +1 (305) 555-0123' } })],
    ['a text that is not JSON', () => new Response('<p>13055550123 is not valid</p>', { status: 500 })],
  ])('does not store the phone when NETOPIA repeats it in %s', async (_what, answer) => {
    net.mockResolvedValueOnce(answer());
    const res = await call({ payer_phone: '+13055550123' });
    expect(res.status).toBe(502);
    expect(await res.text()).not.toMatch(/0123/);
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: expect.stringContaining('***') });
    expect(JSON.stringify(db.tables.payment_intents)).not.toMatch(/0123/);
  });
  // The answer is kept up to 500 characters: cut first, a phone over the limit left ten of its eleven digits.
  it.each([
    ['is not JSON', 500, (text: string) => text],
    ['is an HTTP error with no refusal', 403, (text: string) => JSON.stringify({ note: text })],
  ])('stores no piece of the phone or the email wherever the cut falls, when the answer %s', async (_what, status, answer) => {
    for (let before = 460; before <= 500; before++) {
      db.tables.payment_intents.length = 0;
      net.mockResolvedValueOnce(new Response(answer(`${'x'.repeat(before)}+13055550123 payer@example.com is not valid`), { status }));
      const res = await call({ payer_phone: '+13055550123' });
      expect(res.status).toBe(502);
      expect(`${await res.text()} ${JSON.stringify(db.tables.payment_intents[0]!.error_message)}`, `${before} before`).not.toMatch(/\+|\d{4}|payer|@/);
    }
  });
  // TG-491: the number on the form is of the person who receives.
  it('never takes the country from the recipient\'s phone', async () => {
    await rejected(422, 'billing_country_required', { billing_country: undefined });
    expect(db.rpc).not.toHaveBeenCalled();
    // A page that was open from before does not have the field.
    expect(await (await call({ billing_country: undefined })).json()).toMatchObject({ detail: 'Vuelve a cargar la página para elegir el país de tu tarjeta.' });
  });
  it.each(['', 'España', 'es', 724, null])('does not start with %j as the country', async billing_country => {
    await rejected(billing_country === null ? 422 : 400, billing_country === null ? 'billing_country_required' : 'invalid_billing_country', { billing_country });
  });
  it.each([['CU', 192, 'Cuba'], ['US', 840, 'United States'], ['RO', 642, 'Romania']])('sends the country the payer chose: %s', async (billing_country, country, countryName) => {
    expect((await call({ billing_country })).status).toBe(200);
    const { order } = JSON.parse(String(net.mock.calls[0][1]!.body));
    expect(order.billing).toMatchObject({ country, countryName, phone: '', city: '' });
    expect(order.shipping).toEqual(order.billing);
  });
  it.each(['CU', 'IR', 'KP', 'SY'])('still refuses a request the gateway marks as %s', async region => {
    await rejected(451, 'region_unsupported', {}, { 'cf-ipcountry': region });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('keeps which fields NETOPIA refused', async () => {
    net.mockResolvedValueOnce(Response.json({ error: { code: '99', message: 'Validation error', details: [{ field: 'order.billing.phone' }] } }, { status: 400 }));
    expect((await call()).status).toBe(502);
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'netopia: Validation error (order.billing.phone)' });
  });
  it.each([undefined, null, {}, 'order.billing.city', [null, 7, { field: 9 }]])('closes the intent when NETOPIA refuses with details %j', async details => {
    net.mockResolvedValueOnce(Response.json({ error: { message: 'Validation error', details } }, { status: 400 }));
    expect((await call()).status).toBe(502);
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'netopia: Validation error' });
  });
  it('logs which headers say where a request comes from, and nobody\'s data', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await call({}, { 'cf-connecting-ip': '203.0.113.7' });
      expect(log).toHaveBeenCalledWith('[netopia] payer', { intent: 'payment_intents-1', country: 'ES', from: 'form', ipcountry: null, names: ['cf-connecting-ip', 'x-forwarded-for'], others: expect.any(Number) });
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/203\.0\.113\.7|payer@example|Test Payer|5355550101/);
    } finally {
      log.mockRestore();
    }
  });
});
