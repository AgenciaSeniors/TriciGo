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
    users: [{ id: USER, role: 'customer', full_name: 'Ana Test', email: 'ana@example.com' }],
    platform_config: [
      { key: 'netopia_enabled', value: true }, { key: 'netopia_environment', value: 'sandbox' },
      { key: 'netopia_sandbox_signature', value: 'TEST-POS' }, { key: 'exchange_rate_max_age_hours', value: 2 },
    ],
    exchange_rates: [{ is_current: true, usd_cup_rate: 400, fetched_at: '2026-12-04T11:00:00Z' }],
    payment_intents: [], corporate_accounts: [], corporate_employees: [],
  };
  db.getUser.mockReset().mockResolvedValue({ data: { user: { id: USER, phone: '5355550101', phone_confirmed_at: '2026-10-01T00:00:00Z' } }, error: null });
  db.rpc.mockReset().mockImplementation(async (name: string) => {
    if (name === '_recharge_shortfall') return { data: 0, error: null };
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
      expect.objectContaining({ values: {
        client_ip: '203.0.113.7', user_agent: null, device_fingerprint: 'test-device', metadata: { card_country: 'CU', card_country_from: 'phone' },
      }, filters: [['id', 'payment_intents-1']] }),
      expect.objectContaining({ values: { stripe_payment_intent_id: 'ntp-test-1', status: 'pending', updated_at: NOW.toISOString() }, filters: [['id', 'payment_intents-1']] }),
    ]);
    expect(net).toHaveBeenCalledTimes(1);
    const init = net.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Authorization: 'test-api-key', 'Content-Type': 'application/json' });
    const billing = { email: 'ana@example.com', phone: '+5355550101', firstName: 'Ana', lastName: 'Test', city: '', country: 192, countryName: 'Cuba', state: '', postalCode: '', details: 'TriciGo wallet recharge' };
    expect(JSON.parse(String(init.body))).toEqual({
      config: { notifyUrl: 'https://example.supabase.co/functions/v1/process-netopia-webhook', redirectUrl: 'tricigo://wallet?source=test&intent=payment_intents-1', language: 'es' },
      payment: { options: { installments: 0, bonus: 0 }, instrument: { type: 'card' }, data: {} },
      order: { posSignature: 'TEST-POS', dateTime: NOW.toISOString(), description: 'TriciGo wallet recharge payment_', orderID: 'payment_intents-1', amount: 25.75, currency: 'USD', billing, shipping: billing,
        products: [{ name: 'TriciGo wallet recharge', code: 'WALLET_RECHARGE', category: 'service', price: 25.75, vat: 0 }], data: { tricigo_intent_id: 'payment_intents-1' } },
    });
  });

  // TG-491: until then every payment said "București, Romania".
  describe('the billing country', () => {
    const session = (user: Row) => db.getUser.mockResolvedValue({ data: { user: { id: USER, ...user } }, error: null });
    const sent = () => JSON.parse(String((net.mock.calls[0][1] as RequestInit).body)).order;

    it.each([
      ['5355550101', 192, 'Cuba'], ['12025550140', 840, 'United States'], ['34612345678', 724, 'Spain'], ['40721234567', 642, 'Romania'],
    ])('is the one of the confirmed phone %s when the app does not send it', async (phone, country, countryName) => {
      session({ phone, phone_confirmed_at: '2026-10-01T00:00:00Z' });
      expect((await call()).status).toBe(200);
      expect(sent().billing).toMatchObject({ country, countryName, phone: `+${phone}`, city: '', state: '', postalCode: '' });
      expect(sent().shipping).toEqual(sent().billing);
    });
    // The phone changed in another place: the screen still had the country of the old one.
    it('of the screen is not the one of the phone any more: no intent, no call to NETOPIA, and it says the one of now', async () => {
      session({ phone: '5355550101', phone_confirmed_at: '2026-10-01T00:00:00Z' });
      expect(await (await call({ billing_country_shown: 'ES' })).json()).toMatchObject({ error: 'billing_country_required', country: 'CU' });
      await rejected(422, 'billing_country_required', { billing_country_shown: 'ES' });
      expect((await call({ billing_country_shown: 'CU' })).status).toBe(200);
      expect(sent().billing).toMatchObject({ country: 192 });
    });
    it('is the one the person chose, whatever their phone says', async () => {
      expect((await call({ billing_country: 'ES' })).status).toBe(200);
      expect(sent().billing).toMatchObject({ country: 724, countryName: 'Spain', phone: '+5355550101' });
    });
    it.each([
      ['no phone', {}],
      ['a phone nobody confirmed', { phone: '5355550101', phone_confirmed_at: null }],
      ['a phone of no country', { phone: '99912345678', phone_confirmed_at: '2026-10-01T00:00:00Z' }],
    ])('is asked for with %s: no intent and no call to NETOPIA', async (_label, user) => {
      session(user);
      // users.phone is what its owner wrote: it proves nothing (00599).
      db.tables.users[0].phone = '+5355550101';
      await rejected(422, 'billing_country_required');
      expect(db.rpc).not.toHaveBeenCalled();
    });
    it('chosen, starts the payment of an account with no phone, whose phone goes empty', async () => {
      session({});
      expect((await call({ billing_country: 'MX' })).status).toBe(200);
      expect(sent().billing).toMatchObject({ country: 484, countryName: 'Mexico', phone: '' });
    });
    it.each(['', 'Cuba', 'cu', 192, 'XX'])('refuses %j', async billing_country => {
      await rejected(400, 'invalid_billing_country', { billing_country });
    });
    it('answers a missing country with what to do, in Spanish', async () => {
      session({});
      expect((await (await call()).json()).detail).toBe('Elige el país de tu tarjeta en tricigo.com.');
    });
    it.each([[undefined, 192, 'Cuba'], ['PA', 591, 'Panama']])('of a company payment follows the same rule (%s)', async (billing_country, country, countryName) => {
      db.tables.corporate_accounts = [{ id: CORP, status: 'approved', created_by: USER }];
      expect((await call({ corporate_account_id: CORP, amount_usd: 100, billing_country })).status).toBe(200);
      expect(sent().billing).toMatchObject({ country, countryName });
    });
    it('is asked for in a company payment too', async () => {
      session({});
      db.tables.corporate_accounts = [{ id: CORP, status: 'approved', created_by: USER }];
      await rejected(422, 'billing_country_required', { corporate_account_id: CORP, amount_usd: 100 });
    });
    it('is of the admin who pays, not of the account they fund', async () => {
      db.tables.users[0].role = 'admin';
      session({ phone: '59899123456', phone_confirmed_at: '2026-10-01T00:00:00Z' });
      expect((await call({ user_id: 'other-user' })).status).toBe(200);
      expect(sent().billing).toMatchObject({ country: 858, countryName: 'Uruguay', phone: '+59899123456' });
    });
    it('of the admin is not left on the row of the account they fund, which its owner can read', async () => {
      const cardOf = () => JSON.stringify(db.queries.filter(q => q.table === 'payment_intents'));
      db.tables.users[0].role = 'admin';
      await call({ user_id: 'other-user', billing_country: 'PA' });
      expect(sent().billing).toMatchObject({ country: 591 });
      expect(cardOf()).not.toMatch(/card_country|"PA"/);
      // On their own it is kept.
      db.queries = [];
      await call({ billing_country: 'PA' });
      expect(cardOf()).toContain('"metadata":{"card_country":"PA","card_country_from":"form"}');
    });
    it('goes with no made-up name or phone', async () => {
      session({});
      db.tables.users[0].full_name = null;
      expect((await call({ billing_country: 'CU' })).status).toBe(200);
      expect(sent().billing).toMatchObject({ firstName: '', lastName: '', phone: '' });
    });
  });

  // TG-493: what is left to cover of a recharge that was returned after the person spent it.
  describe('with an earlier recharge left to cover', () => {
    let owed: unknown;
    let failure: { code?: string; message: string } | null;
    beforeEach(() => {
      owed = 3000; failure = null;
      db.rpc.mockImplementation(async (name: string) => {
        if (name === 'check_topup_velocity') return { data: { allowed: true }, error: null };
        if (name === '_recharge_shortfall') return { data: failure ? null : owed, error: failure };
        throw new Error(`Unexpected RPC: ${name}`);
      });
    });
    const inserted = () => db.queries.find(q => q.table === 'payment_intents' && q.op === 'insert')?.values;

    const SAID = { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 };
    it.each([
      undefined, null, 3000, {}, { ...SAID, owed_cup: 2999 }, { ...SAID, covers_cup: 2999, arrives_cup: 7001 }, { ...SAID, arrives_cup: 6999 },
      { ...SAID, owed_cup: '3000' },
    ])('does not open the payment when the app said %j: it answers with the numbers', async shortfall => {
      const res = await call({ shortfall });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ ok: false, error: 'recharge_shortfall', shortfall: SAID, exchange_rate: 400, detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.' });
      expect(inserted()).toBeUndefined();
      expect(net).not.toHaveBeenCalled();
      expect(db.rpc).toHaveBeenCalledWith('_recharge_shortfall', { p_user_id: USER });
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
      // What the screen said at 390. The payment is created at 400.
      const res = await call({ shortfall: { owed_cup: 25000, covers_cup: 9750, arrives_cup: 0 } });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ shortfall: { owed_cup: 25000, covers_cup: 10000, arrives_cup: 0 }, exchange_rate: 400 });
      expect(inserted()).toBeUndefined();
    });
    // Another recharge has just covered it and the dollar fell: nothing comes out of this one, and less arrives than what they read.
    it('asks again when nothing is owed any more and less arrives than the app said', async () => {
      owed = 0;
      const res = await call({ shortfall: { owed_cup: 100, covers_cup: 100, arrives_cup: 10400 } });
      expect(res.status).toBe(409);
      expect(await res.json()).toMatchObject({ error: 'recharge_shortfall', shortfall: { owed_cup: 0, covers_cup: 0, arrives_cup: 10000 }, exchange_rate: 400 });
      expect(db.tables.payment_intents).toEqual([]);
      expect(net).not.toHaveBeenCalled();
    });
    it.each([[{ owed_cup: 0, covers_cup: 0, arrives_cup: 10000 }], [{ owed_cup: 100, covers_cup: 100, arrives_cup: 9900 }]])('and opens it when at least that arrives: %j', async shortfall => {
      owed = 0;
      expect((await call({ shortfall })).status).toBe(200);
      expect(db.tables.payment_intents[0].recovers_cup).toBeUndefined();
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
      expect(db.rpc).not.toHaveBeenCalledWith('_recharge_shortfall', expect.anything());
    });
    it('does not ask when somebody else pays, nor for a company', async () => {
      db.tables.users[0].role = 'admin';
      expect((await call({ user_id: 'other-user' })).status).toBe(200);
      db.tables.corporate_accounts = [{ id: CORP, status: 'approved', created_by: USER }];
      expect((await call({ corporate_account_id: '00000000-0000-4000-8000-000000000001', amount_usd: 100 })).status).toBe(200);
      expect(db.rpc).not.toHaveBeenCalledWith('_recharge_shortfall', expect.anything());
    });
  });

  // The rule that refuses these countries did not change with TG-491: only what it can read is logged.
  it.each(['CU', 'IR', 'KP', 'SY'])('still refuses a request the gateway marks as %s, whatever the card', async region => {
    await rejected(451, 'region_unsupported', { billing_country: 'ES' }, { Authorization: 'Bearer test-token', 'cf-ipcountry': region });
    expect(db.getUser).not.toHaveBeenCalled();
  });
  it('logs one line per payment, with the headers that say where it comes from and no address', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await call({}, { Authorization: 'Bearer test-token', 'x-real-ip': '203.0.113.7' });
      expect(log).toHaveBeenCalledWith('[netopia] payer', { intent: 'payment_intents-1', country: 'CU', from: 'phone', ipcountry: null, names: ['x-forwarded-for', 'x-real-ip'], others: expect.any(Number) });
      const said = JSON.stringify(log.mock.calls);
      expect(said).not.toMatch(/203\.0\.113\.7|test-token|5355550101|ana@example|Ana Test/);
      // The cron that keeps the function warm (00465) is not a payment.
      log.mockClear();
      await call({}, { 'x-keepwarm': '1' });
      expect(log).not.toHaveBeenCalled();
    } finally {
      log.mockRestore();
    }
  });
  // The row is of the account an admin funds, and its owner reads it. Cut first, a piece over the limit stayed there.
  it.each([
    ['is not JSON', 500, (text: string) => text],
    ['is an HTTP error with no refusal', 403, (text: string) => JSON.stringify({ note: text })],
  ])('stores no piece of the phone or the email of who pays wherever the cut falls, when the answer %s', async (_what, status, answer) => {
    db.tables.users[0].role = 'admin';
    for (let before = 460; before <= 500; before++) {
      db.tables.payment_intents.length = 0;
      net.mockResolvedValueOnce(new Response(answer(`${'x'.repeat(before)}+5355550101 ana@example.com is not valid`), { status }));
      const res = await call({ user_id: 'other-user' });
      expect(res.status).toBe(502);
      expect(`${await res.text()} ${JSON.stringify(db.tables.payment_intents[0]!.error_message)}`, `${before} before`).not.toMatch(/\+|\d{4}|ana|@/);
    }
  });
  it('a refusal that repeats the phone is stored and logged without it', async () => {
    const logs = vi.spyOn(console, 'log').mockImplementation(() => {});
    net.mockResolvedValueOnce(Response.json({ error: { code: '99', message: 'Invalid phone +5355550101' } }, { status: 400 }));
    expect((await call()).status).toBe(502);
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'netopia: Invalid phone ***' });
    expect(JSON.stringify(logs.mock.calls)).not.toContain('55550101');
    logs.mockRestore();
  });
  it('keeps which fields NETOPIA refused', async () => {
    net.mockResolvedValueOnce(Response.json({ error: { code: '99', message: 'Validation error', details: [{ field: 'order.billing.city' }] } }, { status: 400 }));
    const res = await call();
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'netopia_error', detail: 'Validation error (order.billing.city)' });
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'netopia: Validation error (order.billing.city)' });
  });
  it.each([undefined, null, {}, 'order.billing.city', [null, 7, { field: 9 }]])('closes the intent when NETOPIA refuses with details %j', async details => {
    net.mockResolvedValueOnce(Response.json({ error: { message: 'Validation error', details } }, { status: 400 }));
    expect((await call()).status).toBe(502);
    expect(db.tables.payment_intents[0]).toMatchObject({ status: 'failed', error_message: 'netopia: Validation error' });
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
