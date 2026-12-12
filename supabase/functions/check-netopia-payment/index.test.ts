import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real check-netopia-payment handler. Replaced:
//  - supabase-js (esm.sh): one payment_intents row, platform_config, and get_recharge_result with
//    the rules of 00736 (its rehearsal checks the SQL);
//  - the rate limiter: has room unless a test says otherwise;
//  - fetch: NETOPIA's status and expire calls, and process-netopia-webhook.
// What it pins: a person may pay again only when NETOPIA's status says the payment ended, nothing
// here credits, and a payment is closed only when it may be.
const limits = vi.hoisted(() => ({ blocked: '' as string, keys: [] as string[] }));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: vi.fn(async (key: string) => {
    limits.keys.push(key);
    const allowed = !limits.blocked || !key.startsWith(limits.blocked);
    return { allowed, remaining: 1, retryAfterMs: allowed ? 0 : 20_000, source: 'db' };
  }),
  rateLimitResponse: vi.fn(() => new Response('{}', { status: 429 })),
}));

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  config: {} as Record<string, unknown>,
  rpcs: [] as string[],
  readError: false,
  updates: 0,
}));

function resultOf(r: Row): string {
  if (r.status === 'completed') return 'credited';
  if (r.status === 'refunded') return 'refunded';
  if (r.status === 'failed') return r.provider_closed_status === 4 ? 'canceled' : r.provider_closed_at ? 'declined' : 'confirming';
  if (r.provider_closed_at && ['created', 'pending', 'expired'].includes(String(r.status))) return 'closed';
  return r.status === 'expired' ? 'unconfirmed' : 'processing';
}

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      if (table === 'platform_config') {
        return {
          select: () => ({
            in: async (_c: string, keys: string[]) => ({
              data: keys.filter((k) => k in db.config).map((key) => ({ key, value: db.config[key] })),
              error: null,
            }),
          }),
        };
      }
      if (table !== 'payment_intents') throw new Error(`unexpected table ${table}`);
      let patch: Row | null = null;
      const preds: ((r: Row) => boolean)[] = [];
      const hit = () => (db.row && preds.every((p) => p(db.row!)) ? db.row : null);
      const q: Record<string, unknown> = {
        select: () => q,
        update: (v: Row) => { patch = v; return q; },
        eq: (c: string, v: unknown) => { preds.push((r) => r[c] === v); return q; },
        in: (c: string, vs: unknown[]) => { preds.push((r) => vs.includes(r[c])); return q; },
        maybeSingle: async () => (db.readError ? { data: null, error: { message: 'down' } } : { data: hit() && { ...hit() }, error: null }),
        then: (ok: (v: unknown) => unknown) => {
          const r = hit();
          if (patch && r) { Object.assign(r, patch); db.updates += 1; }
          return Promise.resolve({ data: null, error: null }).then(ok);
        },
      };
      return q;
    },
    rpc: async (fn: string) => {
      db.rpcs.push(fn);
      if (fn !== 'get_recharge_result') throw new Error(`unexpected rpc ${fn}`);
      return { data: db.row ? resultOf(db.row) : null, error: null };
    },
  }),
}));

const ID = '8c1b25c4-9c44-4f05-b2a2-fa261f7611aa';
const NTP = '525385531';
// Fake key material: same shape as a real secret key, not a credential.
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
  NETOPIA_LIVE_API_KEY: 'test-api-key',
  ALLOWED_ORIGINS: 'https://tricigo.com',
};

/** NETOPIA's answers to the status call, in order; the last one repeats. */
let statuses: (number | 'timeout' | 'html' | 'none' | { status: number; orderID: string } | { payment: Record<string, unknown> })[];
/** What happens to our row while NETOPIA answers the first status call. */
let meanwhile: (() => void) | null;
let expire: () => Response | Promise<Response>;
let webhook: () => Response | Promise<Response>;
let calls: { url: string; body: Record<string, unknown> }[];
const called = (part: string) => calls.filter((c) => c.url.includes(part));

const net = vi.fn(async (input: unknown, init?: RequestInit) => {
  const url = String(input);
  calls.push({ url, body: JSON.parse(String(init?.body ?? '{}')) });
  if (url.endsWith('/operation/status')) {
    meanwhile?.();
    meanwhile = null;
    const next = statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    if (next === 'timeout') throw new DOMException('timed out', 'TimeoutError');
    if (next === 'html') return new Response('<html>502</html>', { status: 502 });
    if (next === 'none') return new Response('{"error":{"code":"99"}}', { status: 200 });
    if (typeof next === 'object' && 'payment' in next) return new Response(JSON.stringify({ payment: next.payment }));
    if (typeof next === 'object') return new Response(JSON.stringify({ order: { orderID: next.orderID }, payment: { status: next.status } }));
    return new Response(JSON.stringify({ payment: { status: next } }));
  }
  if (url.endsWith('/operation/expire')) return expire();
  if (url.endsWith('/process-netopia-webhook')) return webhook();
  throw new Error(`unexpected fetch ${url}`);
});

let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', net);
  await import('./index.ts');
});

beforeEach(() => {
  limits.blocked = '';
  limits.keys = [];
  db.config = { netopia_environment: 'live', netopia_live_signature: 'TEST-POS' };
  db.rpcs = [];
  db.readError = false;
  db.updates = 0;
  seed('failed');
  statuses = [12];
  meanwhile = null;
  expire = () => new Response('{"error":{"code":"00"}}');
  webhook = () => { db.row!.status = 'completed'; return new Response('{"errorCode":0}'); };
  calls = [];
  for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); });

function seed(status: string, extra: Row = {}) {
  const changed = new Date(Date.now() - 10 * 60_000).toISOString();
  db.row = {
    id: ID, status, intent_type: 'recharge', payment_provider: 'netopia', stripe_payment_intent_id: NTP,
    provider_closed_at: null, provider_closed_status: null, created_at: changed, updated_at: changed, ...extra,
  };
}

async function check(body: unknown = { intent_id: ID }) {
  const res = await handler(new Request('https://example.supabase.co/functions/v1/check-netopia-payment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://tricigo.com', 'x-forwarded-for': '1.2.3.4' },
    body: JSON.stringify(body),
  }));
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, origin: res.headers.get('Access-Control-Allow-Origin') };
}

describe('what each NETOPIA status allows', () => {
  const ENDED = [4, 23];
  const CHARGED = [3, 5];

  it.each(Array.from({ length: 24 }, (_, i) => i + 1).concat(0, 99))('status %i of a declined payment', async (status) => {
    statuses = [status];
    const { status: http, body } = await check();
    expect(http).toBe(200);
    expect(body).toEqual({ result: status === 4 ? 'canceled' : ENDED.includes(status) ? 'declined' : CHARGED.includes(status) ? 'credited' : 'confirming' });
    expect(db.row!.provider_closed_status).toBe(ENDED.includes(status) ? status : null);
    expect(called('process-netopia-webhook')).toHaveLength(CHARGED.includes(status) ? 1 : 0);
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it.each([['pending', 'closed', 'processing'], ['expired', 'closed', 'unconfirmed']])('a payment without a notice (%s)', async (row, ended, open) => {
    seed(row);
    statuses = [23];
    expect((await check()).body).toEqual({ result: ended });
    seed(row);
    statuses = [12];
    expect((await check()).body).toEqual({ result: open });
  });

  it.each(['timeout', 'html', 'none'] as const)('no usable answer (%s) is not a result', async (bad) => {
    statuses = [bad];
    expect(await check()).toMatchObject({ status: 503, body: { error: 'provider_unavailable' } });
    expect(db.updates).toBe(0);
  });

  it('the status of another order closes nothing', async () => {
    statuses = [{ status: 23, orderID: 'bb5193ac-1648-41bb-b29e-cdaed0020c81' }];
    expect((await check()).body).toEqual({ result: 'confirming' });
    expect(db.updates).toBe(0);
  });
});

describe('a charged payment', () => {
  it('is credited only by the webhook, with the stored ntpID', async () => {
    statuses = [3];
    await check();
    expect(called('process-netopia-webhook')[0]!.body).toEqual({ order: { orderID: ID }, payment: { ntpID: NTP, status: 3 } });
    expect(db.rpcs).toEqual(['get_recharge_result']);
    expect(db.updates).toBe(0);
  });

  it('passes on the amount, currency and card of the status as they come', async () => {
    // Without the amount, process_recharge_payment skips its amount check (CC-03), and the real
    // notice that arrives later is skipped as a repeat: the receipt would have no card.
    const instrument = { panMasked: '9****1234', issuer: 'VISA', panCategory: 'DEBIT' };
    statuses = [{ payment: { status: 5, amount: 20.6, currency: 'USD', instrument, ntpID: 'not-ours' } }];
    await check();
    expect(called('process-netopia-webhook')[0]!.body).toEqual({
      order: { orderID: ID },
      payment: { ntpID: NTP, status: 5, amount: 20.6, currency: 'USD', instrument },
    });
  });

  it('stays without a result when the webhook refuses it', async () => {
    statuses = [3];
    webhook = () => new Response('{}', { status: 503 });
    expect((await check()).body).toEqual({ result: 'confirming' });
  });

  it('does not wait for a slow webhook', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    statuses = [3];
    webhook = () => new Promise<Response>(() => {});
    const pending = check();
    await vi.advanceTimersByTimeAsync(6_000);
    expect((await pending).body).toEqual({ result: 'confirming' });
  });
});

describe('closing a payment at NETOPIA', () => {
  beforeEach(() => { db.config.netopia_close_enabled = true; });

  it.each([1, 12])('in %i: closes it and believes only the status that follows', async (before) => {
    statuses = [before, 23];
    expect((await check()).body).toEqual({ result: 'declined' });
    expect(called('/operation/expire')[0]!.body).toEqual({ posID: 'TEST-POS', ntpID: NTP, orderID: ID });
    expect(db.row!.provider_closed_status).toBe(23);
  });

  it('a decline that arrives while NETOPIA answers starts the two minutes again', async () => {
    seed('pending');
    statuses = [12, 23];
    meanwhile = () => Object.assign(db.row!, { status: 'failed', updated_at: new Date().toISOString() });
    expect((await check()).body).toEqual({ result: 'confirming' });
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it('a payment credited while NETOPIA answers is not closed', async () => {
    statuses = [12, 23];
    meanwhile = () => Object.assign(db.row!, { status: 'completed' });
    expect((await check()).body).toEqual({ result: 'credited' });
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it('a row that cannot be read again is not closed', async () => {
    meanwhile = () => { db.readError = true; };
    await check();
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it('an OK from expire followed by 12 is not closed', async () => {
    statuses = [12, 12];
    expect((await check()).body).toEqual({ result: 'confirming' });
    expect(called('/operation/expire')).toHaveLength(1);
    expect(db.updates).toBe(0);
  });

  it('a failed expire followed by 23 is closed', async () => {
    expire = () => { throw new TypeError('network'); };
    statuses = [12, 23];
    expect((await check()).body).toEqual({ result: 'declined' });
  });

  it('paid while it was being closed: credited', async () => {
    statuses = [12, 3];
    expect((await check()).body).toEqual({ result: 'credited' });
    expect(called('process-netopia-webhook')).toHaveLength(1);
  });

  it('no status after expire is not a result', async () => {
    statuses = [12, 'timeout'];
    expect((await check()).status).toBe(503);
    expect(db.updates).toBe(0);
  });

  it.each([2, 6, 11, 13, 14, 15])('never in %i', async (status) => {
    statuses = [status];
    await check();
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it.each([[119, 0], [121, 1]])('%i seconds after the last change: %i calls', async (seconds, times) => {
    seed('failed', { updated_at: new Date(Date.now() - seconds * 1000).toISOString() });
    await check();
    expect(called('/operation/expire')).toHaveLength(times);
  });

  it.each([undefined, false, 'false', '"false"'])('not with the switch at %s', async (value) => {
    db.config.netopia_close_enabled = value;
    await check();
    expect(called('/operation/expire')).toHaveLength(0);
  });

  it.each([true, 'true', '"true"'])('with the switch at %s', async (value) => {
    db.config.netopia_close_enabled = value;
    await check();
    expect(called('/operation/expire')).toHaveLength(1);
  });
});

describe('status 1, created and not processed', () => {
  beforeEach(() => { statuses = [1]; });

  it.each([['pending', 'processing'], ['expired', 'unconfirmed']])('%s: not enough by itself', async (row, result) => {
    seed(row);
    expect((await check()).body).toEqual({ result });
  });

  it.each(['pending', 'expired'])('%s: enough with its switch on, and nothing is stored', async (row) => {
    db.config.netopia_retry_unprocessed = 'true';
    seed(row);
    expect((await check()).body).toEqual({ result: 'not_started' });
    expect(db.updates).toBe(0);
  });

  it('never after a decline', async () => {
    db.config.netopia_retry_unprocessed = true;
    expect((await check()).body).toEqual({ result: 'confirming' });
  });
});

describe('who and how often', () => {
  it.each([
    ['completed', {}, 'credited'],
    ['refunded', {}, 'refunded'],
    ['processing', {}, 'processing'],
    ['failed', { provider_closed_at: '2026-12-10T00:00:00Z' }, 'declined'],
    ['failed', { stripe_payment_intent_id: null }, 'confirming'],
  ])('%s %o: answered from the row, without asking NETOPIA', async (status, extra, result) => {
    seed(status, extra);
    expect((await check()).body).toEqual({ result });
    expect(calls).toHaveLength(0);
  });

  it('an unknown id and a payment of another kind get the same answer', async () => {
    db.row = null;
    const missing = await check();
    seed('failed', { payment_provider: 'stripe' });
    const stripe = await check();
    seed('failed', { intent_type: 'ride_payment' });
    const ride = await check();
    expect([missing.body, stripe.body, ride.body]).toEqual([{ result: 'unknown' }, { result: 'unknown' }, { result: 'unknown' }]);
    expect(calls).toHaveLength(0);
  });

  it.each([{}, { intent_id: 'x' }, { intent_id: `${ID}' or 1=1` }, null])('refuses %o', async (body) => {
    expect((await check(body)).status).toBe(400);
  });

  it.each(['check-netopia-ip:', 'check-netopia-intent:', 'check-netopia-intent-day:'])('over the limit %s nothing is asked', async (key) => {
    limits.blocked = key;
    expect((await check()).status).toBe(429);
    expect(calls).toHaveLength(0);
  });

  it('counts by IP and by payment', async () => {
    await check();
    expect(limits.keys).toEqual(['check-netopia-ip:1.2.3.4', `check-netopia-intent:${ID}`, `check-netopia-intent-day:${ID}`]);
  });

  it('a database that does not answer is not a result', async () => {
    db.readError = true;
    expect((await check()).status).toBe(503);
  });

  it('answers our web and no other origin', async () => {
    expect((await check()).origin).toBe('https://tricigo.com');
  });
});
