import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real send-sms-otp handler. Replaced: supabase-js (esm.sh) with a small
// in-memory database (otp_codes and platform_config rows, with the filters the
// handler uses), the DB-backed rate limiter (an in-memory counter per key with the
// same atomic "increment, then compare" as check_rate_limit; the test can force a
// bucket full and sees every refund), and the D7 sender. A test can swap the fake
// limiter for the real _shared/rate-limiter.ts (`limiter.real`), which then talks
// to the fake database's rpc().

type RealLimiter = typeof import('../_shared/rate-limiter.ts');
const limiter = vi.hoisted(() => {
  const counts = new Map<string, number>();
  const full: string[] = [];
  const self = {
    counts,
    full,
    real: null as null | RealLimiter,
    rateLimit: vi.fn(async (key: string, max: number, windowMs: number) => {
      if (self.real) return self.real.rateLimit(key, max, windowMs);
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      const allowed = count <= max && !full.some((prefix) => key.startsWith(prefix));
      return { allowed, remaining: allowed ? max - count : 0, retryAfterMs: allowed ? 0 : 3_600_000, source: 'db' as const };
    }),
    refundRateLimit: vi.fn(async (key: string, windowMs: number, source?: 'db' | 'memory') => {
      if (self.real) return self.real.refundRateLimit(key, windowMs, source);
      const count = counts.get(key) ?? 0;
      if (count > 0) counts.set(key, count - 1);
    }),
    rateLimitResponse: vi.fn(
      (retryAfterMs: number) =>
        new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) },
        }),
    ),
  };
  return self;
});
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: limiter.rateLimit,
  refundRateLimit: limiter.refundRateLimit,
  rateLimitResponse: limiter.rateLimitResponse,
}));

const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('../_shared/d7.ts', () => d7);

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  tables: { otp_codes: [] as Row[], platform_config: [] as Row[] } as Record<string, Row[]>,
  inserted: [] as Row[],
  /** Tables whose reads fail (the pause switch and the cooldown must fail open). */
  failReads: new Set<string>(),
  nextId: 1,
  /** Runs after a select on otp_codes returns: a verify landing between the read and the write. */
  afterCodeRead: null as null | (() => void),
  /** Answers rpc() calls when set (the real rate limiter's check/refund_rate_limit). */
  rpc: null as null | ((name: string, args: unknown) => { data: unknown; error: unknown }),
  rpcCalls: [] as string[],
  /** Updates on otp_codes after this many succeed answer { error } like PostgREST (null = never). */
  failUpdatesAfter: null as null | number,
  updates: 0,
  /** Inserts into these tables never answer (a slow sms_deliveries write after the provider accepted). */
  hangInsertTables: new Set<string>(),
  /** How many inserts were left hanging. */
  hungInserts: 0,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  type Filter = (r: Row) => boolean;
  const cmp = (a: unknown, b: unknown) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
  function query(table: string) {
    const filters: Filter[] = [];
    let op: 'select' | 'update' | 'delete' | 'insert' = 'select';
    let patch: Row = {};
    let toInsert: Row | null = null;
    let order: { col: string; asc: boolean } | null = null;
    let limit = Infinity;
    let single: 'none' | 'maybe' | 'one' = 'none';
    const rows = () => db.tables[table] ?? (db.tables[table] = []);
    const run = async () => {
      if (op === 'insert' && db.hangInsertTables.has(table)) {
        db.hungInserts += 1;
        return new Promise<never>(() => {});
      }
      if (op === 'insert') {
        // The primary key, as in PostgreSQL: a second row with the same id is a 23505.
        if (toInsert?.id != null && rows().some((r) => r.id === toInsert!.id)) {
          return { data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${table}_pkey"` } };
        }
        const row = { id: `row-${db.nextId++}`, attempts: 0, verified_at: null, created_at: new Date().toISOString(), ...toInsert };
        rows().push(row);
        db.inserted.push(row);
        return { data: single === 'none' ? [row] : row, error: null };
      }
      if (op === 'select' && db.failReads.has(table)) {
        return { data: null, error: { message: 'boom', code: '57014' } };
      }
      let hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op === 'delete') {
        db.tables[table] = rows().filter((r) => !hit.includes(r));
        return { data: null, error: null };
      }
      if (op === 'update' && table === 'otp_codes') {
        db.updates += 1;
        if (db.failUpdatesAfter !== null && db.updates > db.failUpdatesAfter) {
          return { data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } };
        }
      }
      if (op === 'update') for (const r of hit) Object.assign(r, patch);
      if (order) {
        const { col, asc } = order;
        hit = [...hit].sort((a, b) => (asc ? cmp(a[col], b[col]) : cmp(b[col], a[col])));
      }
      hit = hit.slice(0, limit).map((r) => ({ ...r }));
      if (op === 'select' && table === 'otp_codes' && db.afterCodeRead) {
        const hook = db.afterCodeRead;
        db.afterCodeRead = null;
        hook();
      }
      if (single === 'none') return { data: hit, error: null };
      return { data: hit[0] ?? null, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      insert: (row: Row) => { op = 'insert'; toInsert = row; return q; },
      update: (p: Row) => { op = 'update'; patch = p; return q; },
      delete: () => { op = 'delete'; return q; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return q; },
      neq: (c: string, v: unknown) => { filters.push((r) => r[c] !== v); return q; },
      is: (c: string, v: unknown) => { filters.push((r) => (r[c] ?? null) === v); return q; },
      gt: (c: string, v: unknown) => { filters.push((r) => cmp(r[c], v) > 0); return q; },
      lt: (c: string, v: unknown) => { filters.push((r) => Number(r[c]) < Number(v)); return q; },
      order: (col: string, o?: { ascending?: boolean }) => { order = { col, asc: o?.ascending !== false }; return q; },
      limit: (n: number) => { limit = n; return q; },
      maybeSingle: () => { single = 'maybe'; return q; },
      single: () => { single = 'one'; return q; },
      abortSignal: () => q,
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => run().then(ok, bad),
    };
    return q;
  }
  return {
    createClient: () => ({
      from: (table: string) => query(table),
      rpc: async (name: string, args: unknown) => {
        db.rpcCalls.push(name);
        return db.rpc ? db.rpc(name, args) : { data: null, error: null };
      },
      auth: { admin: { getUserById: async () => ({ data: { user: null } }) } },
    }),
  };
});

const PHONE = '+5355512345';
const DEMO = '+5355550100';
const IP = '152.206.10.20';
const DAY_KEY = `otp-send-day:${PHONE}`;
const PHONE_KEY = `send-sms-otp:phone:${PHONE}`;
const IP_KEY = `send-sms-otp:${IP}`;
const LOCK_KEY = `otp-send-lock:${PHONE}`;
const MIN = 60 * 1000;
const SENT_BODY = { success: true, message: 'Verification sent via SMS', provider: 'd7' };
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
  D7_API_TOKEN: 'd7-test',
  DEMO_PHONE: DEMO,
  DEMO_OTP_CODE: '482915',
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
  limiter.counts.clear();
  limiter.full.length = 0;
  limiter.real = null;
  limiter.rateLimit.mockClear();
  limiter.refundRateLimit.mockClear();
  limiter.rateLimitResponse.mockClear();
  d7.sendSmsViaD7.mockReset();
  d7.sendSmsViaD7.mockResolvedValue({ ok: true });
  db.tables = { otp_codes: [], platform_config: [] };
  db.inserted = [];
  db.failReads.clear();
  db.afterCodeRead = null;
  db.rpc = null;
  db.rpcCalls = [];
  db.failUpdatesAfter = null;
  db.updates = 0;
  db.hangInsertTables.clear();
  db.hungInserts = 0;
});

/** Buckets whose key starts with one of `prefixes` are over their limit. */
const fill = (...prefixes: string[]) => limiter.full.push(...prefixes);

const send = (phone = PHONE) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-sms-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': IP },
      body: JSON.stringify({ phone }),
    }),
  );

const iso = (msFromNow: number) => new Date(Date.now() + msFromNow).toISOString();
/** An active code for PHONE: last texted `sentAgoMs` ago (its expiry is that send + 10 min). */
function activeCode(o: { code?: string; attempts?: number; sentAgoMs: number; createdAgoMs?: number }) {
  const row = {
    id: `seed-${db.nextId++}`,
    phone: PHONE,
    code: o.code ?? '135791',
    attempts: o.attempts ?? 0,
    verified_at: null,
    created_at: iso(-(o.createdAgoMs ?? o.sentAgoMs)),
    expires_at: iso(10 * MIN - o.sentAgoMs),
  };
  db.tables.otp_codes.push(row);
  return row;
}
const pause = (value: unknown) => db.tables.platform_config.push({ key: 'sms_otp_paused', value });

const callsFor = (prefix: string) => limiter.rateLimit.mock.calls.filter(([key]) => String(key).startsWith(prefix));
const refundsFor = (key: string) => limiter.refundRateLimit.mock.calls.filter(([k]) => k === key);
const smsText = (i = 0) => String(d7.sendSmsViaD7.mock.calls[i][1]);

describe('send-sms-otp daily cap per number', () => {
  it('takes one token a day per number, from a budget of 15', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(callsFor('otp-send-day:')).toEqual([[DAY_KEY, 15, 24 * 60 * MIN]]);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });

  it('sends nothing once the number used its day, and gives back the 10-minute token', async () => {
    fill('otp-send-day:');
    const res = await send();
    expect(res.status).toBe(429);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(db.inserted).toEqual([]);
    expect(refundsFor(PHONE_KEY)).toHaveLength(1);
    expect(refundsFor(DAY_KEY)).toEqual([]);
  });

  it('gives the day token back when D7 does not send', async () => {
    d7.sendSmsViaD7.mockResolvedValue({ ok: false, error: 'rejected' });
    const res = await send();
    expect(res.status).toBe(502);
    // Given back where the limiter counted it (the fake limiter answers 'db').
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(DAY_KEY, 24 * 60 * MIN, 'db');
  });

  it('leaves the store-review demo numbers out of it (fixed code, no SMS)', async () => {
    fill('otp-send-day:');
    const res = await send(DEMO);
    expect(res.status).toBe(200);
    expect(callsFor('otp-send-day:')).toEqual([]);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });
});

describe('send-sms-otp per-number budget', () => {
  it('allows 3 codes per number every 10 minutes', async () => {
    await send();
    expect(callsFor('send-sms-otp:phone:')).toEqual([[PHONE_KEY, 3, 10 * MIN]]);
  });

  it('gives back the cooldown lock when the day budget is used up', async () => {
    fill('otp-send-day:');
    expect((await send()).status).toBe(429);
    expect(limiter.counts.get(LOCK_KEY) ?? 0).toBe(0);
    expect((await send()).status).toBe(429); // honest 429 again, not a held-back 200
  });

  it('gives back the cooldown lock when the shared budget for foreign numbers is used up', async () => {
    const foreign = '+12025550199';
    fill('send-sms-otp:foreign:');
    expect((await send(foreign)).status).toBe(429);
    expect(limiter.counts.get(`otp-send-lock:${foreign}`) ?? 0).toBe(0);
  });

  it('says it is the day cap for other countries, and only then', async () => {
    fill('send-sms-otp:foreign:');
    const capped = await send('+12025550199');
    expect(capped.status).toBe(429);
    expect(capped.headers.get('Retry-After')).toBe('3600');
    expect(await capped.json()).toEqual({
      error: 'Too many requests. Try again later.', reason: 'foreign_daily_cap', retryAfterSec: 3600,
    });
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();

    // A Cuban number does not touch that budget, and its own limits carry no reason.
    expect((await send()).status).toBe(200);
    fill('send-sms-otp:phone:');
    const own = await send('+12025550198');
    expect(own.status).toBe(429);
    expect(await own.json()).not.toHaveProperty('reason');
  });

  it('gives back the cooldown lock when the 10-minute budget is used up', async () => {
    fill('send-sms-otp:phone:');
    const res = await send();
    expect(res.status).toBe(429);
    expect(limiter.counts.get(LOCK_KEY) ?? 0).toBe(0);
  });
});

describe('send-sms-otp numbers from other countries (TG-130)', () => {
  const texted = () => d7.sendSmsViaD7.mock.calls.map(([phone]) => phone);

  it.each([
    ['+34 612.345-678', '+34612345678'],
    ['+1 (202) 555-0199', '+12025550199'],
    ['+61 412 345 678', '+61412345678'],
    // A Cuban number is the same one however it is written.
    ['50000007', '+5350000007'],
    ['53 5000 0007', '+5350000007'],
    ['+53 5000 0007', '+5350000007'],
  ])('%s is texted at %s, and the code is stored for that number', async (typed, e164) => {
    expect((await send(typed)).status).toBe(200);
    expect(texted()).toEqual([e164]);
    expect(db.inserted).toEqual([expect.objectContaining({ phone: e164 })]);
  });

  it.each(['+500 51234', '+682 51234', '+51234567'])('never texts a Cuban mobile for %s: it gets no code', async (typed) => {
    expect((await send(typed)).status).toBe(400);
    expect(texted()).toEqual([]);
    expect(db.inserted).toEqual([]);
  });
});

describe('send-sms-otp code', () => {
  it('stores and texts the same six-digit code', async () => {
    await send();
    const code = String(db.inserted[0]?.code);
    expect(code).toMatch(/^\d{6}$/);
    expect(smsText()).toContain(code);
  });
});

describe('send-sms-otp pause switch (platform_config.sms_otp_paused)', () => {
  it.each([[true], ['true']])('sends nothing and answers sms_paused when the switch is %j', async (value) => {
    pause(value);
    const res = await send();
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ success: false, reason: 'sms_paused' });
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(db.inserted).toEqual([]);
    // Every token it took is back: the IP token, and no per-number bucket was touched.
    expect(limiter.counts.get(IP_KEY)).toBe(0);
    expect(callsFor('send-sms-otp:phone:')).toEqual([]);
    expect(callsFor('otp-send-day:')).toEqual([]);
    expect(callsFor('otp-send-lock:')).toEqual([]);
  });

  it('keeps the store-review demo numbers working while paused', async () => {
    pause(true);
    const res = await send(DEMO);
    expect(res.status).toBe(200);
    expect(db.inserted).toEqual([expect.objectContaining({ phone: DEMO, code: '482915' })]);
  });

  it.each([[false], ['false']])('sends as normal when the switch is %j', async (value) => {
    pause(value);
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });

  it('sends as normal when the switch cannot be read (fails open)', async () => {
    db.failReads.add('platform_config');
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });
});

describe('send-sms-otp 60-second cooldown per number', () => {
  it('sends nothing when the number was texted 30 s ago, with the same 200 body as a send', async () => {
    activeCode({ sentAgoMs: 30_000 });
    const res = await send();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SENT_BODY);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(db.inserted).toEqual([]);
  });

  it('does not take any per-number token for a request it holds back', async () => {
    activeCode({ sentAgoMs: 30_000 });
    await send();
    expect(callsFor('send-sms-otp:phone:')).toEqual([]);
    expect(callsFor('otp-send-day:')).toEqual([]);
  });

  it('sends one SMS for three requests that arrive together, and answers all three the same', async () => {
    const responses = await Promise.all([send(), send(), send()]);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(db.inserted).toHaveLength(1);
    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(SENT_BODY);
    }
    expect(callsFor('send-sms-otp:phone:')).toHaveLength(1);
    expect(limiter.counts.get(PHONE_KEY)).toBe(1);
    expect(limiter.counts.get(DAY_KEY)).toBe(1);
  });

  it('lets the resend button through 61 s after the last SMS', async () => {
    activeCode({ sentAgoMs: 61_000 });
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });

  it('does not start the cooldown when D7 rejects the send', async () => {
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    expect((await send()).status).toBe(502);
    expect(limiter.counts.get(LOCK_KEY) ?? 0).toBe(0);
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(2);
  });

  it('sends when the cooldown check cannot read the codes (fails open)', async () => {
    activeCode({ sentAgoMs: 30_000 });
    db.failReads.add('otp_codes');
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });

  it('a request held back by the lock gives its own lock token back', async () => {
    await Promise.all([send(), send()]);
    expect(limiter.counts.get(LOCK_KEY)).toBe(1);
  });
});

describe('send-sms-otp resend repeats a code that is still valid', () => {
  it('texts the same code again, without a new row and without resetting the attempts', async () => {
    const row = activeCode({ code: '246802', attempts: 2, sentAgoMs: 2 * MIN });
    const res = await send();
    expect(res.status).toBe(200);
    expect(db.inserted).toEqual([]);
    expect(smsText()).toContain('246802');
    const stored = db.tables.otp_codes.find((r) => r.id === row.id)!;
    expect(stored.attempts).toBe(2);
    // The resend restarts the 10 minutes, so the SMS's "vence en 10 min" holds.
    expect(Date.parse(String(stored.expires_at))).toBeGreaterThan(Date.now() + 9.9 * MIN);
  });

  it('issues a new code when the current one used its 5 attempts', async () => {
    activeCode({ code: '246802', attempts: 5, sentAgoMs: 2 * MIN });
    await send();
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0].code).not.toBe('246802');
    expect(smsText()).toContain(String(db.inserted[0].code));
  });

  it('issues a new code when a check leaves one attempt between the read and the resend', async () => {
    const row = activeCode({ code: '246802', attempts: 3, sentAgoMs: 2 * MIN });
    db.afterCodeRead = () => { row.attempts = 4; };
    await send();
    expect(db.inserted).toHaveLength(1);
    expect(smsText()).not.toContain('246802');
  });

  it('a check that lands while the SMS is out never leaves the texted code without attempts', async () => {
    // verify_cuba_otp checks the newest active row. Here it runs while D7 is sending, on
    // a code with one attempt left: the texted code must still have one when the SMS lands.
    activeCode({ code: '246802', attempts: 4, sentAgoMs: 2 * MIN });
    d7.sendSmsViaD7.mockImplementationOnce(async () => {
      const newest = db.tables.otp_codes
        .filter((r) => r.phone === PHONE && r.verified_at === null)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
      newest.attempts = Number(newest.attempts) + 1;
      return { ok: true };
    });
    expect((await send()).status).toBe(200);
    const texted = db.tables.otp_codes.find((r) => smsText().includes(String(r.code)))!;
    expect(Number(texted.attempts)).toBeLessThan(5);
  });

  it('issues a new code when the current one was first sent more than 20 minutes ago', async () => {
    activeCode({ code: '246802', sentAgoMs: 2 * MIN, createdAgoMs: 21 * MIN });
    await send();
    expect(db.inserted).toHaveLength(1);
  });

  it('puts the old expiry back when D7 rejects the resend', async () => {
    const row = activeCode({ code: '246802', sentAgoMs: 2 * MIN });
    const before = row.expires_at;
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    expect((await send()).status).toBe(502);
    expect(db.tables.otp_codes.find((r) => r.id === row.id)!.expires_at).toBe(before);
  });
});

describe('send-sms-otp rate-limit keys (watchdog 00556 and sms-delivery-health-check.sql)', () => {
  it('adds no key under send-sms-otp: besides the per-phone and per-IP buckets', async () => {
    await Promise.all([send(), send()]);
    activeCode({ sentAgoMs: 10_000 });
    await send();
    const keys = new Set(limiter.rateLimit.mock.calls.map(([k]) => String(k)));
    for (const key of keys) {
      if (key.startsWith('send-sms-otp:')) expect([PHONE_KEY, IP_KEY]).toContain(key);
    }
  });

  it('leaves send-sms-otp:phone: at one count per real send and 0 for a failed one', async () => {
    await Promise.all([send(), send(), send()]);
    expect(limiter.counts.get(PHONE_KEY)).toBe(1);
    db.tables.otp_codes = [];
    limiter.counts.clear();
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    await send();
    expect(limiter.counts.get(PHONE_KEY)).toBe(0);
  });
});

describe('send-sms-otp when check_rate_limit fails and the limiter counts in memory', () => {
  // The real _shared/rate-limiter.ts, with a configured client whose check_rate_limit
  // errors (so every token is counted in this isolate's memory) and whose
  // refund_rate_limit answers fine. A give-back has to land in memory, where the token
  // was taken: sent to the database, the send lock stayed taken for 60 s and the retry
  // got a "sent" 200 with no SMS. The memory outlives a test, so each test has its own
  // number.
  let n = 0;
  const nextPhone = () => `+53555123${60 + n++}`;
  const lockKey = (phone: string) => `otp-send-lock:${phone}`;

  beforeEach(async () => {
    limiter.real = await vi.importActual<RealLimiter>('../_shared/rate-limiter.ts');
    db.rpc = (name) =>
      name === 'check_rate_limit'
        ? { data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } }
        : { data: null, error: null };
  });

  it('gives the lock back in memory when D7 rejects the send, so the immediate retry texts', async () => {
    const phone = nextPhone();
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    expect((await send(phone)).status).toBe(502);
    const retry = await send(phone);
    expect(retry.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(2);
    expect(db.rpcCalls).not.toContain('refund_rate_limit');
  });

  it('requests held back by the lock give their own token back and leave the holder holding it', async () => {
    const phone = nextPhone();
    const responses = await Promise.all([send(phone), send(phone), send(phone)]);
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    // The holder's token is still there: one more taker is refused.
    expect((await limiter.real!.rateLimit(lockKey(phone), 1, 60_000)).allowed).toBe(false);
  });

  it('frees the lock for a retry when the holder of a burst fails at D7', async () => {
    const phone = nextPhone();
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    const burst = await Promise.all([send(phone), send(phone), send(phone)]);
    expect(burst.map((r) => r.status).sort()).toEqual([200, 200, 502]);
    const retry = await send(phone);
    expect(retry.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(2);
  });
});

describe('send-sms-otp when giving back the expiry fails', () => {
  // When D7 rejects a send, undoExpiry puts the code's expires_at back so the retry is
  // not held back by the 60 s cooldown. PostgREST answers a failed update with
  // { error } instead of throwing, so the failure has to be read from that answer
  // (cross-review sms-send-brake-v2, R1).
  it('logs a new code whose expiry could not be moved out of the cooldown', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    db.failUpdatesAfter = 0;
    expect((await send()).status).toBe(502);
    expect(logged.mock.calls.some(([m]) => String(m).includes('could not undo the code expiry'))).toBe(true);
    logged.mockRestore();
  });

  it('logs a repeated code whose old expiry could not be put back', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    activeCode({ code: '246802', sentAgoMs: 2 * MIN });
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    db.failUpdatesAfter = 1; // the repeat lands, the rollback fails
    expect((await send()).status).toBe(502);
    expect(logged.mock.calls.some(([m]) => String(m).includes('could not undo the code expiry'))).toBe(true);
    logged.mockRestore();
  });

  it('then holds the immediate retry back with a 200 and no SMS, the accepted cost', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, error: 'rejected' });
    db.failUpdatesAfter = 0;
    expect((await send()).status).toBe(502);
    const retry = await send();
    expect(retry.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});

describe('send-sms-otp provider chain (_shared/sms.ts)', () => {
  it('answers 503 and gives every token back when no provider of the chain is configured', async () => {
    const token = env.D7_API_TOKEN;
    delete env.D7_API_TOKEN;
    try {
      const res = await send();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'SMS service not configured' });
      expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
      expect(db.inserted).toEqual([]);
      expect(limiter.counts.get(PHONE_KEY)).toBe(0);
      expect(limiter.counts.get(DAY_KEY)).toBe(0);
      expect(limiter.counts.get(IP_KEY)).toBe(0);
    } finally {
      env.D7_API_TOKEN = token;
    }
  });

  it('texts the code to D7 with the tracker and eventType otp, so sms_deliveries gets its row', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(d7.sendSmsViaD7.mock.calls[0][0]).toBe(PHONE);
    // TG-152: the stored code's id and the attempt kind travel with it (never on the wire).
    const otpId = db.inserted[0].id;
    expect(d7.sendSmsViaD7.mock.calls[0][2]).toEqual({
      tracker: expect.anything(), eventType: 'otp', signal: expect.any(AbortSignal), onAccepted: expect.any(Function),
      track: { otpId, attemptKind: 'first' },
    });
    // Every TG-152 switch off: the merge-base direct insert, untracked (no allowance a later claim
    // could count on), recording when it was handed to the provider; sms_otp_issue is not called.
    expect(db.inserted[0]).toMatchObject({ last_dispatch_at: expect.any(String) });
    expect(db.inserted[0].dispatch_tracked ?? false).toBe(false);
    expect(db.rpcCalls).not.toContain('sms_otp_issue');
  });

  it.each([['{oops'], [{ '+535': ['messaggio'] }], [['d7']]])(
    'still sends the code through D7 when sms_routes is %j',
    async (value) => {
      db.tables.platform_config.push({ key: 'sms_routes', value });
      const res = await send();
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(smsText()).toContain(String(db.inserted[0]?.code));
    },
  );
});

// TG-37 delivery 2: the real _shared/digits.ts behind the real _shared/sms.ts; only fetch is replaced.
describe('send-sms-otp through Digits Cloud (_shared/digits.ts)', () => {
  const ROUTES = { default: ['d7', 'digits'], '+5355': ['digits', 'd7'] };
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let digitsAnswer: { status: number; json: unknown };

  beforeEach(() => {
    env.DIGITS_PUBLIC_KEY = 'pk_test';
    env.DIGITS_SECRET_KEY = 'sk_test';
    digitsAnswer = { status: 200, json: { success: true, message: 'ok', data: { id: 'msg-1', status: 1, phone: PHONE } } };
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify(digitsAnswer.json), { status: digitsAnswer.status }),
    );
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    delete env.DIGITS_PUBLIC_KEY;
    delete env.DIGITS_SECRET_KEY;
  });

  const digitsBody = (i = 0) => JSON.parse(String((fetchSpy.mock.calls[i][1] as RequestInit).body));
  const storedCode = () => String(db.inserted.find((r) => typeof r.code === 'string')?.code);

  it('sends the code it stored to Digits first for a number whose prefix routes there, and D7 is not called', async () => {
    db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES });
    const res = await send();
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://api.totp.digits-cloud.com/api/Otp/Send');
    expect(digitsBody()).toMatchObject({ phone: PHONE, code: storedCode(), language: 'es' });
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(db.inserted.find((r) => r.provider === 'digits')).toMatchObject({ request_id: 'msg-1', status: 'sent' });
  });

  // Cross-review R1-01: the provider's time limit covers the acceptance, never the bookkeeping after it.
  it('counts the code as sent when Digits accepted and the sms_deliveries insert never finishes: no D7, no refund', async () => {
    const { DIGITS_SEND_TIMEOUT_MS } = await import('../_shared/sms.ts');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      db.hangInsertTables.add('sms_deliveries');
      db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES });
      const pending = send();
      // Digits answered and the insert started: only then let its time limit pass.
      await vi.waitFor(() => expect(db.hungInserts).toBe(1));
      await vi.advanceTimersByTimeAsync(DIGITS_SEND_TIMEOUT_MS);
      const res = await pending;
      expect(res.status).toBe(200);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
      expect(limiter.refundRateLimit).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  // 2026-12-06 12:08 UTC: Digits took more than 10 s to accept the first send after the deploy, the limit cut it,
  // and the code also went out through D7 (paid twice; Digits delivered it, with no sms_deliveries row).
  it('waits for Digits when it takes 12 s to accept, instead of also sending the code through D7', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES });
      fetchSpy.mockImplementation((_url, init) =>
        new Promise<Response>((resolve, reject) => {
          const signal = (init as RequestInit | undefined)?.signal;
          const timer = setTimeout(
            () => resolve(new Response(JSON.stringify(digitsAnswer.json), { status: digitsAnswer.status })),
            12_000,
          );
          signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(new DOMException('The signal has been aborted', 'AbortError'));
          });
        }),
      );
      const pending = send();
      await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(12_000);
      const res = await pending;
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
      expect(db.inserted.find((r) => r.provider === 'digits')).toMatchObject({ request_id: 'msg-1', status: 'sent' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to D7 with the same code when Digits refuses', async () => {
    db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES });
    digitsAnswer = { status: 400, json: { success: false, message: 'refused' } };
    const res = await send();
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(smsText()).toContain(digitsBody().code);
    expect(digitsBody().code).toBe(storedCode());
  });

  it('goes to D7 when the Digits keys are missing', async () => {
    delete env.DIGITS_SECRET_KEY;
    db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES });
    const res = await send();
    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
  });

  it('keeps D7 first for a number on the default route', async () => {
    db.tables.platform_config.push({ key: 'sms_routes', value: { default: ['d7', 'digits'] } });
    await send();
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('tries Digits first on the default route while the D7 balance is empty', async () => {
    db.tables.platform_config.push({ key: 'sms_routes', value: { default: ['d7', 'digits'] } });
    db.tables.platform_config.push({ key: 'sms_balance_status', value: 'empty' });
    db.tables.platform_config.push({ key: 'sms_balance_at', value: new Date().toISOString() });
    const res = await send();
    expect(res.status).toBe(200);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(digitsBody().code).toBe(storedCode());
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });
});

// ── TG-152 release A: the extra submission of a login code, against a fake of the 00786 functions.
// The fake keeps the same rules as the SQL (newest row, unverified, unexpired, attempts below 4,
// tracked, one claim); the locking itself is proven by supabase/tests/00786 with real sessions.
describe('send-sms-otp one extra submission per code (TG-152)', () => {
  const A = '+5363555012'; // a +536 number: Digits only on a resend
  const B = '+5358880142';
  const ROUTES_00727 = { default: ['d7', 'digits'], '+536': ['digits', 'd7'] };
  let fetchSpy: ReturnType<typeof vi.spyOn>;
  let digitsAnswers: Array<{ status: number; json: unknown } | 'network'>;
  const waited: Promise<unknown>[] = [];

  const otp = () => db.tables.otp_codes;
  const deliveries = () => db.tables.sms_deliveries ?? (db.tables.sms_deliveries = []);
  const nowIso = () => new Date().toISOString();
  const plusMs = (ms: number) => new Date(Date.now() + ms).toISOString();

  function fake00786(name: string, args: Record<string, unknown>): { data: unknown; error: unknown } {
    if (name === 'sms_otp_issue') {
      // 00786 round 2: the caller chooses the id; an id that already exists is a 23505 and the
      // whole call (its expire-previous UPDATE included) rolls back.
      if (args.p_id != null && otp().some((r) => r.id === args.p_id)) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "otp_codes_pkey"' } };
      }
      if (args.p_expire_previous) {
        for (const r of otp()) if (r.phone === args.p_phone && r.verified_at == null && String(r.expires_at) > nowIso()) r.expires_at = nowIso();
      }
      const row = { id: (args.p_id as string | undefined) ?? `iss-${db.nextId++}`, phone: args.p_phone, code: args.p_code, attempts: 0, verified_at: null, created_at: nowIso(),
        expires_at: plusMs(Number(args.p_ttl_seconds) * 1000), dispatch_tracked: true, last_dispatch_at: nowIso(), repeat_claimed_at: null };
      otp().push(row);
      db.inserted.push(row);
      return { data: { id: row.id }, error: null };
    }
    if (name === 'sms_otp_claim_repeat' || name === 'sms_otp_claim_fallback') {
      const row = otp().find((r) => r.id === args.p_otp_id && r.phone === args.p_phone);
      if (!row) return { data: { status: 'gone' }, error: null };
      if (!row.dispatch_tracked) return { data: { status: 'untracked' }, error: null };
      if (row.verified_at) return { data: { status: 'verified' }, error: null };
      if (String(row.expires_at) <= nowIso()) return { data: { status: 'expired' }, error: null };
      if (row.repeat_claimed_at) return { data: { status: 'spent' }, error: null };
      if (name === 'sms_otp_claim_fallback') {
        Object.assign(row, { repeat_claimed_at: nowIso(), repeat_reason: 'fallback', repeat_target: args.p_target, last_dispatch_at: nowIso() });
        return { data: { status: 'claimed', claimed_at: row.repeat_claimed_at }, error: null };
      }
      if (Number(row.attempts) >= 4) return { data: { status: 'attempts' }, error: null };
      if (args.p_check_only) return { data: { status: 'eligible' }, error: null };
      const claim = { status: 'claimed', code: row.code, phone: row.phone, claimed_at: nowIso(),
        previous_expires_at: row.expires_at, previous_dispatch_at: row.last_dispatch_at };
      Object.assign(row, { repeat_claimed_at: claim.claimed_at, repeat_reason: args.p_reason, repeat_target: args.p_target,
        repeat_outcome: 'pending', last_dispatch_at: nowIso(), expires_at: plusMs(Number(args.p_ttl_seconds) * 1000) });
      return { data: claim, error: null };
    }
    if (name === 'sms_otp_finish_repeat') {
      const row = otp().find((r) => r.id === args.p_otp_id);
      if (!row || row.repeat_claimed_at !== args.p_claimed_at) return { data: { status: 'not_owner' }, error: null };
      row.repeat_outcome = args.p_outcome;
      if (args.p_outcome === 'rejected' && !row.verified_at) {
        row.expires_at = args.p_previous_expires_at;
        row.last_dispatch_at = args.p_previous_dispatch_at;
      }
      return { data: { status: 'recorded' }, error: null };
    }
    if (name === 'sms_delivery_record_send') {
      deliveries().push({ request_id: args.p_request_id, provider: args.p_provider, status: 'sent', sent_at: nowIso(),
        otp_id: args.p_otp_id, attempt_kind: args.p_attempt_kind, digits_reference: args.p_digits_reference });
      return { data: { result: 'inserted', status: 'sent' }, error: null };
    }
    return { data: null, error: { code: 'PGRST202', message: 'not found' } };
  }

  /** A code of `phone` handed to `provider` `sentAgoMs` ago, linked to its accepted attempt. */
  function tracked(phone: string, provider: 'd7' | 'digits', sentAgoMs: number, extra: Record<string, unknown> = {}) {
    const row = {
      id: `O-${db.nextId++}`, phone, code: '004219', attempts: 1, verified_at: null,
      created_at: plusMs(-sentAgoMs), expires_at: plusMs(10 * MIN - sentAgoMs), last_dispatch_at: plusMs(-sentAgoMs),
      dispatch_tracked: true, repeat_claimed_at: null, ...extra,
    };
    otp().push(row);
    deliveries().push({ request_id: provider === 'd7' ? 'd1' : 'g1', provider, status: 'sent', sent_at: row.created_at, otp_id: row.id });
    return row;
  }
  const switchOn = () => db.tables.platform_config.push({ key: 'sms_otp_manual_resend_routing', value: true });
  const recoveryOn = () => db.tables.platform_config.push({ key: 'sms_otp_d7_recovery', value: true });
  /** An rpc answer that never arrives (a statement stuck on a lock). */
  const never = () => new Promise<never>(() => {}) as unknown as { data: unknown; error: unknown };
  const routes = () => db.tables.platform_config.push({ key: 'sms_routes', value: ROUTES_00727 });
  const digitsCalls = () => fetchSpy.mock.calls.filter(([url]) => String(url).includes('digits-cloud'));
  const digitsCode = (i = 0) => JSON.parse(String((digitsCalls()[i][1] as RequestInit).body)).code;
  const lockKey = (p: string) => `otp-send-lock:${p}`;

  beforeEach(() => {
    env.DIGITS_PUBLIC_KEY = 'pk_test';
    env.DIGITS_SECRET_KEY = 'sk_test';
    db.rpc = (name, args) => fake00786(name, args as Record<string, unknown>);
    digitsAnswers = [];
    fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      const next = digitsAnswers.shift() ?? { status: 200, json: { success: true, message: 'ok', data: { id: 'g2', status: 1 } } };
      if (next === 'network') throw new TypeError('fetch failed');
      return new Response(JSON.stringify(next.json), { status: next.status });
    });
    waited.length = 0;
    vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => waited.push(p) });
    routes();
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    delete env.DIGITS_PUBLIC_KEY;
    delete env.DIGITS_SECRET_KEY;
    vi.unstubAllGlobals();
    vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] }, serve: () => {} });
  });

  it('A at 59.999 s is held back; at 60 s one Digits send of the same code, no D7, ten more minutes, attempts kept', async () => {
    switchOn();
    const O = tracked(A, 'digits', 59_000);
    expect((await send('63555012')).status).toBe(200);
    expect(digitsCalls()).toHaveLength(0);
    O.last_dispatch_at = plusMs(-60_000);
    const res = await send('63555012');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SENT_BODY);
    expect(digitsCalls()).toHaveLength(1);
    expect(digitsCode()).toBe('004219');
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(O).toMatchObject({ attempts: 1, repeat_reason: 'manual', repeat_target: 'digits', repeat_outcome: 'accepted' });
    expect(Date.parse(String(O.expires_at)) - Date.now()).toBeGreaterThan(9 * MIN);
    expect(deliveries().find((d) => d.request_id === 'g2')).toMatchObject({ otp_id: O.id, attempt_kind: 'manual_repeat' });
  });

  it.each([
    ['a Digits rejection', { status: 400, json: { success: false, message: 'refused' } }, 502, true],
    ['a Digits network failure (ambiguous)', 'network' as const, 502, false],
  ])('A at 60 s with %s: %s, zero D7, the claim spent', async (_label, answer, status, restored) => {
    switchOn();
    const O = tracked(A, 'digits', 60_000);
    const before = O.expires_at;
    digitsAnswers = [answer];
    const res = await send(A);
    expect(res.status).toBe(status);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(O.repeat_claimed_at).not.toBeNull();
    expect(O.expires_at === before).toBe(restored);
    expect(limiter.counts.get(lockKey(A)) ?? 0).toBe(0); // the user refund path stays
  });

  it('A at 60 s without Digits credentials: 503 unavailable, nothing spent', async () => {
    switchOn();
    delete env.DIGITS_SECRET_KEY;
    const O = tracked(A, 'digits', 60_000);
    const res = await send(A);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ reason: 'unavailable' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(O.repeat_claimed_at).toBeNull();
  });

  it('R1: a fresh empty Digits balance makes a +536 repeat unavailable, claim, phone budget and lock back', async () => {
    switchOn();
    db.tables.platform_config.push({ key: 'sms_digits_balance_status', value: 'empty' });
    db.tables.platform_config.push({ key: 'sms_digits_balance_at', value: plusMs(-8 * MIN) });
    const O = tracked(A, 'digits', 60_000);
    const res = await send(A);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: 'SMS provider unavailable', reason: 'unavailable' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(O.repeat_claimed_at).toBeNull();
    expect(limiter.counts.get(`send-sms-otp:phone:${A}`) ?? 0).toBe(0);
    expect(limiter.counts.get(lockKey(A)) ?? 0).toBe(0);
  });

  it('R2: with the switch off, an empty Digits status changes nothing for A (today\'s chain, Digits first)', async () => {
    db.tables.platform_config.push({ key: 'sms_digits_balance_status', value: 'empty' });
    db.tables.platform_config.push({ key: 'sms_digits_balance_at', value: plusMs(-8 * MIN) });
    const O = tracked(A, 'digits', 60_000);
    const res = await send(A);
    expect(res.status).toBe(200);
    expect(digitsCalls()).toHaveLength(1);
    expect(O.repeat_claimed_at).toBeNull();
  });

  it('B after d1 goes through Digits; B after g1 with D7 healthy goes through D7, the same code', async () => {
    switchOn();
    tracked(B, 'd7', 60_000);
    expect((await send(B)).status).toBe(200);
    expect(digitsCalls()).toHaveLength(1);
    expect(digitsCode()).toBe('004219');
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();

    db.tables.otp_codes = [];
    db.tables.sms_deliveries = [];
    fetchSpy.mockClear();
    limiter.counts.clear();
    tracked(B, 'digits', 60_000);
    d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'd2' });
    expect((await send(B)).status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(smsText()).toContain('004219');
    expect(d7.sendSmsViaD7.mock.calls[0][2]).toMatchObject({ track: { attemptKind: 'manual_repeat' } });
    expect(digitsCalls()).toHaveLength(0);
  });

  it('after g1 with a fresh empty D7 balance the repeat uses Digits alone', async () => {
    switchOn();
    db.tables.platform_config.push({ key: 'sms_balance_status', value: 'empty' });
    db.tables.platform_config.push({ key: 'sms_balance_at', value: plusMs(-8 * MIN) });
    tracked(B, 'digits', 60_000);
    expect((await send(B)).status).toBe(200);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(digitsCalls()).toHaveLength(1);
  });

  it.each([
    ['HTTP 400', { ok: false, status: 400 }],
    ['success false in a 200', { ok: false, status: 200 }],
  ])('R4: B after g1, D7 answers %s: Digits in the same request, one claim', async (_l, answer) => {
    switchOn();
    const O = tracked(B, 'digits', 60_000);
    d7.sendSmsViaD7.mockResolvedValue(answer);
    const res = await send(B);
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(digitsCalls()).toHaveLength(1);
    expect(O.repeat_reason).toBe('manual');
  });

  it.each([['a timeout', { ok: false, status: 0, error: 'timeout' }], ['a 5xx', { ok: false, status: 503 }]])(
    'R4: B after g1, D7 answers with %s: 502, zero Digits calls, the claim spent', async (_l, answer) => {
      switchOn();
      const O = tracked(B, 'digits', 60_000);
      d7.sendSmsViaD7.mockResolvedValue(answer);
      const res = await send(B);
      expect(res.status).toBe(502);
      expect(digitsCalls()).toHaveLength(0);
      expect(O.repeat_claimed_at).not.toBeNull();
    });

  it('R2: switch off, B after d1 repeats through the normal chain (D7 first) and the claim stays unspent', async () => {
    const O = tracked(B, 'd7', 60_000);
    const res = await send(B);
    expect(res.status).toBe(200);
    expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    expect(smsText()).toContain('004219');
    expect(O.repeat_claimed_at).toBeNull();
    expect(db.rpcCalls).not.toContain('sms_otp_claim_repeat');
  });

  it('once the allowance is spent, a later request issues a new code and expires the old one at once', async () => {
    switchOn();
    const O = tracked(B, 'd7', 120_000, { repeat_claimed_at: plusMs(-60_000), last_dispatch_at: plusMs(-60_000) });
    const res = await send(B);
    expect(res.status).toBe(200);
    const fresh = otp().find((r) => r.id !== O.id);
    expect(fresh).toBeDefined();
    expect(Date.parse(String(O.expires_at))).toBeLessThanOrEqual(Date.now());
    expect(digitsCalls()).toHaveLength(1); // the resend route: the other provider than d1
    expect(digitsCode()).toBe(fresh!.code);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });

  it('a lost claim race answers the held-back 200 with nothing sent and every token back', async () => {
    switchOn();
    const O = tracked(B, 'd7', 60_000);
    const real = db.rpc!;
    db.rpc = (name, args) => {
      if (name === 'sms_otp_claim_repeat') O.repeat_claimed_at = nowIso(); // another request won meanwhile
      return real(name, args);
    };
    const res = await send(B);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SENT_BODY);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
    expect(otp()).toHaveLength(1);
    expect(limiter.counts.get(`send-sms-otp:phone:${B}`) ?? 0).toBe(0);
  });

  describe('first send', () => {
    // The claim gate (R5, fail closed) exists only while a switch that relies on it is on.
    beforeEach(() => recoveryOn());

    it('spends the claim before Digits when D7 times out, and Digits gets the fallback kind', async () => {
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      const res = await send(B);
      expect(res.status).toBe(200);
      const row = otp()[0];
      expect(row).toMatchObject({ repeat_reason: 'fallback', repeat_target: 'digits' });
      expect(d7.sendSmsViaD7.mock.calls[0][2]).toMatchObject({ track: { otpId: row.id, attemptKind: 'first' } });
      expect(deliveries().find((d) => d.request_id === 'g2')).toMatchObject({ otp_id: row.id, attempt_kind: 'fallback' });
    });

    it.each([
      ['fails', () => ({ data: null, error: { code: '57014', message: 'timeout' } })],
      ['answers spent', () => ({ data: { status: 'spent' }, error: null })],
    ])('R5: when the claim write %s, no Digits call, 502 and every token back', async (_l, answer) => {
      const warns: string[] = [];
      vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warns.push(a.join(' ')); });
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_claim_fallback' ? answer() : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(502);
      expect(digitsCalls()).toHaveLength(0);
      expect(limiter.counts.get(lockKey(B)) ?? 0).toBe(0);
      if (_l === 'fails') expect(warns.join('\n')).toContain('fallback_claim_write_failed');
      expect(warns.join('\n')).not.toContain('5358880142');
    });
  });

  // Cross-review of PR #1552 (R1, R2): with the three switches off the send path is the
  // merge-base one. The first SMS never waits on sms_otp_issue and the fallback never on a claim.
  describe('cross-review R1/R2: switches off keep the merge-base send path', () => {
    it('R1: D7 times out and sms_otp_claim_fallback fails with 57014: 200, one D7 call, one Digits call', async () => {
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_claim_fallback'
        ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
        : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(digitsCalls()).toHaveLength(1);
      expect(db.rpcCalls).not.toContain('sms_otp_claim_fallback');
    });

    it.each([
      ['answers 57014', () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })],
      ['throws', () => { throw new Error('connection reset'); }],
      ['never answers', never],
    ])('R2: sms_otp_issue %s: the first SMS still goes out from the direct insert', async (_l, answer) => {
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_issue' ? answer() : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(otp()).toHaveLength(1);
      expect(smsText()).toContain(String(otp()[0].code));
      expect(db.rpcCalls).not.toContain('sms_otp_issue');
    }, 8000);
  });

  // With a switch on (the extra-submission guarantee in use), an uncertain issuance degrades to
  // sending: the code goes from a direct, untracked insert, so the fallback runs as on the merge
  // base and no later claim can count on that code's allowance.
  describe('cross-review R2: switch on, an uncertain sms_otp_issue degrades to sending', () => {
    it.each([
      ['answers 57014', () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })],
      ['throws', () => { throw new Error('connection reset'); }],
      ['never answers', never],
    ])('sms_otp_issue %s: 200, D7 timeout then Digits, the row untracked', async (_l, answer) => {
      recoveryOn();
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_issue' ? answer() : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(digitsCalls()).toHaveLength(1);
      expect(otp()).toHaveLength(1);
      expect(otp()[0].dispatch_tracked ?? false).toBe(false);
      expect(digitsCode()).toBe(otp()[0].code);
    }, 10000);

    it('a manual claim that answers 57014 degrades to today\'s repeat: the same code, the normal chain, no new code', async () => {
      switchOn();
      const O = tracked(B, 'd7', 60_000);
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_claim_repeat'
        ? { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }
        : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(smsText()).toContain('004219');
      expect(otp()).toHaveLength(1);
      expect(O.repeat_claimed_at).toBeNull();
    });

    it('a tracked issuance keeps the R5 gate: a claim that never answers stops the fallback', async () => {
      recoveryOn();
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      const real = db.rpc!;
      db.rpc = (name, args) => (name === 'sms_otp_claim_fallback' ? never() : real(name, args));
      const res = await send(B);
      expect(res.status).toBe(502);
      expect(digitsCalls()).toHaveLength(0);
    }, 10000);
  });

  // Cross-review round 2 (R2, P1): an uncertain issuance must never leave two consumable rows.
  // The EF chooses the row id once; sms_otp_issue and the degraded insert share it, so the
  // primary key keeps one row whichever commits first.
  describe('cross-review round 2 R2: one consumable issuance', () => {
    const active = (phone: string) => otp().filter((r) => r.phone === phone && r.verified_at == null && String(r.expires_at) > nowIso());
    const issueArgs: Record<string, unknown>[] = [];
    /** sms_otp_issue answered by `answer`; its arguments are kept. */
    function issueWith(answer: (args: Record<string, unknown>, real: typeof db.rpc) => unknown) {
      const real = db.rpc!;
      db.rpc = (name, args) => {
        if (name !== 'sms_otp_issue') return real(name, args);
        issueArgs.push(args as Record<string, unknown>);
        return answer(args as Record<string, unknown>, real) as { data: unknown; error: unknown };
      };
    }
    const fail57014 = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    beforeEach(() => { issueArgs.length = 0; recoveryOn(); });

    it('a late sms_otp_issue that commits after the fallback insert fails on the key: one row, the same id', async () => {
      let late: Promise<unknown> = Promise.resolve();
      let lateAnswer: unknown;
      issueWith((args, real) => {
        late = new Promise((done) => setTimeout(() => { lateAnswer = real!('sms_otp_issue', args); done(lateAnswer); }, 3500));
        return late;
      });
      const res = await send(B);
      expect(res.status).toBe(200);
      await late;
      expect(lateAnswer).toMatchObject({ error: { code: '23505' } });
      expect(otp()).toHaveLength(1);
      expect(otp()[0].id).toBe(issueArgs[0].p_id);
      expect(smsText()).toContain(String(otp()[0].code));
    }, 10000);

    it.each([
      ['answers 57014', () => fail57014],
      ['throws', () => { throw new Error('connection reset'); }],
    ])('sms_otp_issue %s before writing: the fallback insert uses the id the EF chose, untracked', async (_l, answer) => {
      issueWith(answer);
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(otp()).toHaveLength(1);
      expect(typeof issueArgs[0].p_id).toBe('string');
      expect(otp()[0].id).toBe(issueArgs[0].p_id);
      expect(otp()[0].dispatch_tracked ?? false).toBe(false);
    });

    it.each([
      ['answers 57014', () => fail57014],
      ['throws', () => { throw new Error('connection reset'); }],
    ])('sms_otp_issue committed but %s: the fallback gets 23505 and uses that tracked row (the claim gate runs)', async (_l, answer) => {
      d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 0, error: 'timeout' });
      issueWith((args, real) => { real!('sms_otp_issue', args); return answer(); });
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(otp()).toHaveLength(1);
      expect(otp()[0]).toMatchObject({ id: issueArgs[0].p_id, dispatch_tracked: true, repeat_reason: 'fallback' });
      expect(db.rpcCalls).toContain('sms_otp_claim_fallback');
      expect(digitsCode()).toBe(otp()[0].code);
    });

    it('a replacement whose sms_otp_issue answers 57014 still expires the previous code', async () => {
      switchOn();
      const O = tracked(B, 'd7', 60_000, { repeat_claimed_at: plusMs(-30_000), repeat_reason: 'manual' });
      issueWith(() => fail57014);
      const res = await send(B);
      expect(res.status).toBe(200);
      expect(active(B)).toHaveLength(1);
      expect(active(B)[0].id).toBe(issueArgs[0].p_id);
      expect(active(B)[0].id).not.toBe(O.id);
      expect(String(O.expires_at) <= nowIso()).toBe(true);
    });
  });

  it('R3: the demo number takes no claim, no 00786 function and no SMS', async () => {
    switchOn();
    expect((await send(DEMO)).status).toBe(200);
    expect(db.rpcCalls.filter((n) => n.startsWith('sms_'))).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('an early D7 failure receipt the sender bound starts the recovery check in the background', async () => {
    const real = db.rpc!;
    db.rpc = (name, args) => (name === 'sms_delivery_record_send'
      ? { data: { result: 'bound', status: 'insufficient_credit' }, error: null }
      : real(name, args));
    // D7 is mocked below the adapter; answer like the real one would after binding.
    d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'd1', tracking: { result: 'bound', status: 'insufficient_credit' } });
    expect((await send(B)).status).toBe(200);
    expect(waited).toHaveLength(1);
    await Promise.all(waited);
  });
});
