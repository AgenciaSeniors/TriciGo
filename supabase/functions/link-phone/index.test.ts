import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real link-phone handler. Replaced: supabase-js (esm.sh) with a fake whose
// verify_cuba_otp answer each test sets, and the DB-backed rate limiter (the test
// decides which buckets are full and sees every refund).
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  refundRateLimit: vi.fn(async () => {}),
  rateLimitResponse: vi.fn(
    (retryAfterMs: number) =>
      new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) },
      }),
  ),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

const db = vi.hoisted(() => ({
  verify: { data: null as unknown, error: null as unknown },
  rpcs: [] as string[],
  /** otp_codes, as the handler reads it. */
  codes: [] as Array<Record<string, string>>,
  /** The users row of somebody else with the same number. */
  clash: [] as Array<Record<string, string>>,
  linked: [] as unknown[],
  logged: [] as Array<Record<string, unknown>>,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'u-1', created_at: '2026-01-01T00:00:00Z' } }, error: null }),
      admin: { updateUserById: async (id: string, values: unknown) => { db.linked.push([id, values]); return { error: null }; } },
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      db.rpcs.push(fn);
      if (fn === 'log_rpc_attempt') db.logged.push(args);
      if (fn === 'verify_cuba_otp') return db.verify;
      return { data: null, error: null };
    },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      const checks: Array<(row: Record<string, string>) => boolean> = [];
      for (const op of ['select', 'neq', 'update']) q[op] = () => q;
      q.eq = (key: string, value: string) => { if (table === 'otp_codes') checks.push((row) => row[key] === value); return q; };
      q.gte = (key: string, value: string) => { checks.push((row) => row[key]! >= value); return q; };
      q.limit = async () => ({
        data: table === 'otp_codes' ? db.codes.filter((row) => checks.every((check) => check(row))) : db.clash, error: null,
      });
      q.then = (ok: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(ok);
      return q;
    },
  }),
}));

const PHONE = '+5355512345';
const FAIL_KEY = `otp-fail-day:${PHONE}`;
const DAY = 24 * 60 * 60 * 1000;
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
};

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  await import('./index.ts');
});

beforeEach(() => {
  limiter.rateLimit.mockReset();
  limiter.refundRateLimit.mockClear();
  failSource = 'db';
  db.verify = { data: { ok: false, error: 'invalid_code', attempts_remaining: 3 }, error: null };
  db.rpcs = [];
  db.codes = [];
  db.clash = [];
  db.linked = [];
  db.logged = [];
});

// Where the fake limiter says it counted the day token (the real one answers 'memory'
// when check_rate_limit fails); every other bucket is counted in the database.
let failSource: 'db' | 'memory' = 'db';
function buckets(...full: string[]) {
  limiter.rateLimit.mockImplementation(async (key: string) => {
    const allowed = !full.some((prefix) => key.startsWith(prefix));
    const source = key.startsWith('otp-fail-day:') ? failSource : 'db';
    return { allowed, remaining: allowed ? 1 : 0, retryAfterMs: allowed ? 0 : 3_600_000, source };
  });
}
const failRefunds = () => limiter.refundRateLimit.mock.calls.filter((c: unknown[]) => c[0] === FAIL_KEY);

const link = () =>
  handler(
    new Request('https://example.supabase.co/functions/v1/link-phone', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer user.jwt.token',
        'x-forwarded-for': '152.206.10.20',
      },
      body: JSON.stringify({ phone: PHONE, code: '123456' }),
    }),
  );

describe('link-phone shares the daily budget of failed codes with verify-otp', () => {
  it('takes a token from the same per-number budget of 20', async () => {
    buckets();
    await link();
    expect(limiter.rateLimit).toHaveBeenCalledWith(FAIL_KEY, 20, DAY);
  });

  it('keeps the token when the code is wrong', async () => {
    buckets();
    const res = await link();
    expect(res.status).toBe(400);
    expect(failRefunds()).toEqual([]);
  });

  it('gives it back when the code is right', async () => {
    buckets();
    db.verify = { data: { ok: true }, error: null };
    const res = await link();
    expect(res.status).toBe(200);
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(FAIL_KEY, DAY, 'db');
  });

  it('gives it back when the check itself fails', async () => {
    buckets();
    db.verify = { data: null, error: { message: 'db down' } };
    const res = await link();
    expect(res.status).toBe(503);
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(FAIL_KEY, DAY, 'db');
  });

  it('does not check any code once the number spent its budget', async () => {
    buckets('otp-fail-day:');
    db.verify = { data: { ok: true }, error: null };
    const res = await link();
    expect(res.status).toBe(429);
    expect(db.rpcs).not.toContain('verify_cuba_otp');
  });
});

describe('link-phone gives the day token back where the limiter counted it', () => {
  // When check_rate_limit fails, the limiter counts the token in the isolate's memory.
  // Given back through refund_rate_limit, it freed nothing and stayed counted as a
  // failed check (cross-review sms-send-brake-v2, same class as R1).
  it('gives it back to memory after a right code, when that is where it was counted', async () => {
    buckets();
    failSource = 'memory';
    db.verify = { data: { ok: true }, error: null };
    await link();
    expect(failRefunds()).toEqual([[FAIL_KEY, DAY, 'memory']]);
  });

  it('and when the check itself fails', async () => {
    buckets();
    failSource = 'memory';
    db.verify = { data: null, error: { message: 'db down' } };
    expect((await link()).status).toBe(503);
    expect(failRefunds()).toEqual([[FAIL_KEY, DAY, 'memory']]);
  });
});

// TG-499: the first request used the code up and linked the phone; the app hears the second one.
describe('a link that arrives twice', () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  beforeEach(() => {
    buckets();
    db.verify = { data: { ok: false, error: 'no_active_code' }, error: null };
  });

  // An older code of the number that is still active makes the check answer the other two.
  it.each(['no_active_code', 'invalid_code', 'too_many_attempts'])('is linked, and gives the failed check back (%s)', async (reason) => {
    db.verify = { data: { ok: false, error: reason }, error: null };
    db.codes = [{ phone: PHONE, code: '123456', verified_at: ago(2_000) }];
    const res = await link();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(db.linked).toEqual([['u-1', { phone: PHONE, phone_confirm: true }]]);
    expect(failRefunds()).toHaveLength(1);
    expect(db.logged.at(-1)).toMatchObject({ p_outcome: 'success', p_metadata: { repeated: true } });
  });

  it.each([
    ['the code was used more than 3 minutes ago', { phone: PHONE, code: '123456', verified_at: '2020-01-01T00:00:00.000Z' }],
    ['another code was used', { phone: PHONE, code: '654321', verified_at: ago(2_000) }],
    ['it was a code of another number', { phone: '+5355599999', code: '123456', verified_at: ago(2_000) }],
  ])('is refused when %s', async (_case, row) => {
    db.codes = [row];
    const res = await link();
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: 'INVALID_CODE' });
    expect(db.linked).toEqual([]);
    expect(failRefunds()).toEqual([]);
  });

  it('a wrong code is wrong, whatever was used before', async () => {
    db.verify = { data: { ok: false, error: 'invalid_code', attempts_remaining: 2 }, error: null };
    db.codes = [{ phone: PHONE, code: '654321', verified_at: ago(2_000) }];
    expect((await link()).status).toBe(400);
    expect(db.linked).toEqual([]);
  });

  it('never takes the number of another account', async () => {
    db.codes = [{ phone: PHONE, code: '123456', verified_at: ago(2_000) }];
    db.clash = [{ id: 'u-2', created_at: '2026-01-01T00:00:00Z' }];
    const res = await link();
    expect(res.status).toBe(409);
    expect(db.linked).toEqual([]);
  });
});
