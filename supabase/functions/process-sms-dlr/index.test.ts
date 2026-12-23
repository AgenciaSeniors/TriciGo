import { readdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECEIPT_RANKS, receiptRank, receiptStatus } from '../_shared/d7-receipt.ts';

// Runs the real process-sms-dlr handler (TG-29, 00710; TG-152, 00810). Replaced: supabase-js
// (esm.sh) with a fake client that keeps sms_deliveries rows in memory and records the RPC calls,
// fetch (D7's balance endpoint), and Deno.
//
// Migrations are applied by hand, so the handler has to work with apply_d7_sms_receipt in the
// database and without it: every check about storing runs both ways. The function here is a model
// of 00810; the real one runs in supabase/tests/00810, against real sessions.
interface Row {
  status: string;
  [k: string]: unknown;
}
interface DbError {
  code: string;
  message: string;
  details?: string;
}
// The requests that store a receipt: the function alone, or the ones the webhook makes by itself.
type Step = 'apply' | 'read' | 'insert' | 'move' | 'touch';

const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  // Calls about the credit alert.
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  rpcError: null as null | { code: string; message: string },
  // Whether the database has apply_d7_sms_receipt, and what it was given.
  hasApply: true,
  applied: [] as Array<Record<string, unknown>>,
  // What it answers instead of its own answer, when set.
  oddAnswer: undefined as unknown,
  // The requests the webhook made to the table by itself.
  requests: [] as Step[],
  // Steps that fail: with an answer that carries an error, or with a client that throws. With
  // faultsLeft, only that many times.
  faults: new Map<Step, DbError | 'throws'>(),
  faultsLeft: Infinity,
  // Runs once between a receipt reading the row (or asking the function) and its write.
  meanwhile: null as null | (() => void | Promise<void>),
  // A write with one of these statuses fails with 23514 (the CHECK of a database that does not
  // have 00710 yet).
  checkRejects: new Set<string>(),
  // What sms_credit_alert_due answers.
  due: true,
  // What D7's balance endpoint answers: a number, or 'fail' for an HTTP 500.
  balance: 0.02 as number | 'fail',
  balanceReads: 0,
  // Milliseconds D7's balance endpoint takes to answer.
  balanceDelayMs: 0,
}));

// The shared rate limiter, with fixed windows the test moves by hand. Counting happens before the
// first await, as in check_rate_limit (one atomic upsert), so concurrent callers race for real.
const limiter = vi.hoisted(() => ({
  window: 0,
  counts: new Map<string, number>(),
  calls: [] as Array<{ key: string; max: number; windowMs: number }>,
}));

vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: async (key: string, max: number, windowMs: number) => {
    limiter.calls.push({ key, max, windowMs });
    const k = `${key}@${limiter.window}`;
    const n = (limiter.counts.get(k) ?? 0) + 1;
    limiter.counts.set(k, n);
    return { allowed: n <= max, remaining: Math.max(0, max - n), retryAfterMs: 0, source: 'db' };
  },
}));

// What a receipt can replace: the scale the rehearsal of 00810 checks the SQL function against.
const RANKS = new Map(
  readFileSync(new URL('../../tests/00810/status-ranks.psv', import.meta.url), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith('#'))
    .map((line) => line.split('|'))
    .map(([status, rank]) => [status, Number(rank)] as const),
);

const CHECK_ERROR: DbError = {
  code: '23514',
  message: 'new row for relation "sms_deliveries" violates check constraint "sms_deliveries_status_check"',
};
/** The error of a step, if it is set to fail. */
const trip = (step: Step, status?: unknown): DbError | null => {
  const fault = db.faultsLeft > 0 ? db.faults.get(step) : undefined;
  if (fault) db.faultsLeft -= 1;
  if (fault === 'throws') throw new TypeError('the client broke');
  return fault ?? (db.checkRejects.has(String(status)) ? CHECK_ERROR : null);
};
const pause = async () => {
  const run = db.meanwhile;
  db.meanwhile = null;
  await run?.();
};

/** public.apply_d7_sms_receipt, or what PostgREST answers when the database does not have it. */
async function applyReceipt(args: Record<string, unknown>) {
  if (!db.hasApply) return { data: null, error: { code: 'PGRST202', message: 'Could not find the function in the schema cache' } };
  db.applied.push(args);
  await pause();
  const id = String(args.p_request_id);
  const status = String(args.p_status);
  const receipt = args.p_receipt as Record<string, unknown>;
  const error = trip('apply', status);
  if (error) return { data: null, error };
  if (db.oddAnswer !== undefined) return { data: db.oddAnswer, error: null };
  const now = new Date().toISOString();
  const row = db.rows.get(id);
  const answer = (outcome: string, left: string) => ({
    data: { changed: outcome === 'created' || outcome === 'advanced', outcome, status: left },
    error: null,
  });
  const said = Object.fromEntries(
    ['recipient', 'originator', 'msg_id', 'tag'].map((k) => [k, row?.[k] || receipt[k] || (k === 'recipient' ? '' : null)]),
  );
  const moved = { status, last_event_at: now, raw_dlr: receipt, ...(status === 'delivered' ? { delivered_at: row?.delivered_at ?? now } : {}) };
  if (!row) {
    db.rows.set(id, { request_id: id, provider: 'd7', sent_at: now, ...said, ...moved });
    return answer('created', status);
  }
  if ((row.provider ?? 'd7') !== 'd7') return answer('other_provider', row.status);
  if (RANKS.get(status)! > RANKS.get(row.status)!) {
    db.rows.set(id, { ...row, ...said, ...moved });
    return answer('advanced', status);
  }
  db.rows.set(id, { ...row, ...said, last_event_at: now });
  return answer('kept', row.status);
}

/** The table, as PostgREST serves it to the requests the webhook makes without the function. */
const table = {
  // Only the columns asked for, and only by request_id: a column missing from the select has to show.
  select: (columns: string) => ({
    eq: (col: string, id: string) => {
      let clientRepeats = true; // supabase-js repeats a failed read three times unless told not to
      const query = {
        retry: (on: boolean) => {
          clientRepeats = on;
          return query;
        },
        maybeSingle: async () => {
          db.requests.push('read');
          const error = trip('read');
          if (error && clientRepeats) db.requests.push('read', 'read', 'read');
          if (error) return { data: null, error };
          const row = col === 'request_id' ? db.rows.get(id) : undefined;
          await pause();
          const whole: Record<string, unknown> = { provider: 'd7', ...row }; // provider has a default
          return { data: row ? Object.fromEntries(columns.split(', ').map((c) => [c, whole[c] ?? null])) : null, error: null };
        },
      };
      return query;
    },
  }),
  insert: async (row: Row) => {
    db.requests.push('insert');
    const error = trip('insert', row.status);
    if (error) return { error };
    const id = String(row.request_id);
    if (db.rows.has(id)) {
      return { error: { code: '23505', message: 'duplicate key value violates unique constraint "sms_deliveries_request_id_key"' } };
    }
    db.rows.set(id, row);
    return { error: null };
  },
  update: (patch: Record<string, unknown>) => {
    const step: Step = 'status' in patch ? 'move' : 'touch';
    const where: Record<string, unknown> = {};
    const run = async () => {
      db.requests.push(step);
      const error = trip(step, patch.status);
      if (error) return { data: null, error };
      const id = String(where.request_id);
      const row = db.rows.get(id);
      if (!row || ('status' in where && where.status !== row.status)) return { data: [], error: null };
      db.rows.set(id, { ...row, ...patch });
      return { data: [{ status: patch.status ?? row.status }], error: null };
    };
    const query = {
      eq: (col: string, value: unknown) => {
        where[col] = value;
        return query;
      },
      select: () => run(),
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then((r) => ok({ ...r, data: null }), ko), // no select, no data
    };
    return query;
  },
};

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      if (fn === 'apply_d7_sms_receipt') return applyReceipt(args ?? {});
      db.rpcCalls.push({ fn, args: args ?? {} });
      if (db.rpcError) return { data: null, error: db.rpcError };
      if (fn === 'sms_credit_alert_due') return { data: db.due, error: null };
      return { data: { alerted: true }, error: null };
    },
    from: (name: string) => {
      if (name !== 'sms_deliveries') throw new Error(`unexpected table ${name}`);
      return table;
    },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
  D7_WEBHOOK_SECRET: 'hook-secret',
  D7_API_TOKEN: 'd7-token',
};

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (String(url).startsWith('https://api.d7networks.com/messages/v1/balance')) {
      db.balanceReads += 1;
      if (db.balanceDelayMs > 0) await new Promise((r) => setTimeout(r, db.balanceDelayMs));
      return db.balance === 'fail'
        ? new Response('{"detail":"boom"}', { status: 500 })
        : new Response(JSON.stringify({ balance: db.balance }), { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  await import('./index.ts');
});

const realSetTimeout = globalThis.setTimeout;
let logs: string[] = [];
beforeEach(() => {
  // The pause before the second try of a receipt (200 ms) is skipped.
  vi.stubGlobal('setTimeout', (fn: () => void, ms?: number) => realSetTimeout(fn, ms === 200 ? 0 : ms));
  db.rows = new Map();
  db.rpcCalls = [];
  db.rpcError = null;
  db.hasApply = true;
  db.applied = [];
  db.oddAnswer = undefined;
  db.requests = [];
  db.faults = new Map();
  db.faultsLeft = Infinity;
  db.meanwhile = null;
  db.checkRejects = new Set();
  db.due = true;
  db.balance = 0.02;
  db.balanceReads = 0;
  db.balanceDelayMs = 0;
  limiter.window += 1;
  limiter.calls = [];
  env.D7_API_TOKEN = 'd7-token';
  logs = [];
  const capture = (...a: unknown[]) => {
    logs.push(a.map(String).join(' '));
  };
  vi.spyOn(console, 'log').mockImplementation(capture);
  vi.spyOn(console, 'warn').mockImplementation(capture);
  vi.spyOn(console, 'error').mockImplementation(capture);
});

const post = (body: BodyInit, contentType?: string) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/process-sms-dlr?secret=hook-secret', {
      method: 'POST',
      body,
      ...(contentType ? { headers: { 'content-type': contentType } } : {}),
    }),
  );
const dlr = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return post(form);
};

const base = { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', recipient: '+5355512345', originator: 'TriciGo', msg_id: 'm-1' };

const WAYS = [
  ['with apply_d7_sms_receipt', true],
  ['before 00810 is applied', false],
] as const;
/** Makes the request that stores a receipt fail: `step` without the function, the function with it. */
const fail = (step: Step, fault: DbError | 'throws' = { code: '08006', message: 'connection failure' }) =>
  db.faults.set(db.hasApply ? 'apply' : step, fault);

describe.each(WAYS)('process-sms-dlr, %s: D7 failure statuses', (_way, hasApply) => {
  beforeEach(() => {
    db.hasApply = hasApply;
  });

  it('acknowledges a guest acceptance receipt without recording the recipient', async () => {
    const res = await dlr({ ...base, tag: 'guest_ride_accepted', status: 'delivered' });
    expect(res.status).toBe(200);
    expect([db.applied, db.requests, db.rows.size]).toEqual([[], [], 0]);
    expect(logs).toEqual([]);
  });

  it.each([['insufficient_credit'], ['Insufficient_credit'], ['INSUFFICIENT_CREDIT']])(
    'stores %s as insufficient_credit and asks for the credit alert',
    async (raw) => {
      db.rows.set('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', status: 'sent' });
      const res = await dlr({ ...base, status: raw });
      expect(res.status).toBe(200);
      expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('insufficient_credit');
      expect(db.rpcCalls).toEqual([
        { fn: 'sms_credit_alert_due', args: {} },
        { fn: 'alert_sms_insufficient_credit', args: { p_request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', p_balance_usd: 0.02 } },
      ]);
      expect(db.balanceReads).toBe(1);
    },
  );

  it.each([['not_reachable'], ['spam_content']])('stores %s as its own final status', async (raw) => {
    db.rows.set('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', status: 'sent' });
    await dlr({ ...base, status: raw });
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe(raw);
    expect(db.rpcCalls).toEqual([]);
  });

  it('asks for the credit alert even when the row is already final', async () => {
    db.rows.set('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', status: 'delivered' });
    const res = await dlr({ ...base, status: 'insufficient_credit' });
    expect(res.status).toBe(200);
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('delivered');
    expect(db.rpcCalls.map((c) => c.fn)).toEqual(['sms_credit_alert_due', 'alert_sms_insufficient_credit']);
  });

  it('answers 200 when the alert function is missing', async () => {
    db.rpcError = { code: 'PGRST202', message: 'Could not find the function' };
    const res = await dlr({ ...base, status: 'insufficient_credit' });
    expect(res.status).toBe(200);
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('insufficient_credit');
  });

  it('retries with failed when the database CHECK does not know the status yet', async () => {
    db.checkRejects = new Set(['insufficient_credit']);
    const res = await dlr({ ...base, status: 'insufficient_credit' });
    expect(res.status).toBe(200);
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('failed');
    expect(db.rpcCalls.map((c) => c.fn)).toEqual(['sms_credit_alert_due', 'alert_sms_insufficient_credit']);
  });

  it('logs the raw value of a status it does not know, without downgrading sent', async () => {
    db.rows.set('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', status: 'sent' });
    const res = await dlr({ ...base, status: 'weird\nSTATUS' });
    expect(res.status).toBe(200);
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('sent');
    expect(logs.some((l) => l.includes('raw="weird STATUS"'))).toBe(true);
    expect(db.rpcCalls).toEqual([]);
  });

  it('never downgrades delivered', async () => {
    db.rows.set('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', status: 'delivered' });
    await dlr({ ...base, status: 'not_reachable' });
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('delivered');
  });

  it('still records delivered with delivered_at', async () => {
    await dlr({ ...base, status: 'delivered' });
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.status).toBe('delivered');
    expect(db.rows.get('0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f')?.delivered_at).toEqual(expect.any(String));
  });

  it('passes no request id when it is not a UUID, and still asks for the alert', async () => {
    const res = await dlr({ ...base, request_id: 'free text, not an id', status: 'insufficient_credit' });
    expect(res.status).toBe(200);
    expect(db.rpcCalls[1]).toEqual({ fn: 'alert_sms_insufficient_credit', args: { p_request_id: null, p_balance_usd: 0.02 } });
  });

  it('inside the cooldown it neither reads the balance nor asks for the alert', async () => {
    db.due = false;
    const res = await dlr({ ...base, status: 'insufficient_credit' });
    expect(res.status).toBe(200);
    expect(db.balanceReads).toBe(0);
    expect(db.rpcCalls.map((c) => c.fn)).toEqual(['sms_credit_alert_due']);
  });

  it('passes the balance D7 reports, so the database can tell a real exhaustion', async () => {
    db.balance = 42.5;
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.rpcCalls[1].args.p_balance_usd).toBe(42.5);
  });

  it('passes null when the balance cannot be read, or there is no D7 token', async () => {
    db.balance = 'fail';
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.rpcCalls[1].args.p_balance_usd).toBeNull();
    db.rpcCalls = [];
    db.balance = 3;
    limiter.window += 1; // the next minute: the read slot is free again
    delete env.D7_API_TOKEN;
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.balanceReads).toBe(1);
    expect(db.rpcCalls[1].args.p_balance_usd).toBeNull();
  });

  it('a burst of receipts reads the D7 balance once, and still alerts once', async () => {
    db.balance = 0;
    db.balanceDelayMs = 20;
    const ids = Array.from({ length: 40 }, (_, i) => `0b7c4f9e-1a2b-4c3d-8e9f-${String(i).padStart(12, '0')}`);
    const res = await Promise.all(ids.map((id) => dlr({ ...base, request_id: id, status: 'insufficient_credit' })));
    expect(res.map((r) => r.status)).toEqual(ids.map(() => 200));
    expect(db.balanceReads).toBe(1);
    expect(db.rpcCalls.filter((c) => c.fn === 'alert_sms_insufficient_credit')).toHaveLength(1);
    expect(ids.every((id) => db.rows.get(id)?.status === 'insufficient_credit')).toBe(true);
    expect(limiter.calls.every((c) => c.max === 1 && c.windowMs === 60_000)).toBe(true);
    expect(new Set(limiter.calls.map((c) => c.key)).size).toBe(1);
  });

  it('an unread balance does not keep a later empty balance from alerting', async () => {
    db.balance = 'fail';
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.rpcCalls[1].args.p_balance_usd).toBeNull();
    // Same minute: the slot is taken, so no second read and no alert call.
    db.balance = 0;
    db.rpcCalls = [];
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.balanceReads).toBe(1);
    expect(db.rpcCalls.map((c) => c.fn)).toEqual(['sms_credit_alert_due']);
    // Next minute: a receipt reads again and the empty balance reaches the alert.
    limiter.window += 1;
    db.rpcCalls = [];
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(db.balanceReads).toBe(2);
    expect(db.rpcCalls[1]).toEqual({
      fn: 'alert_sms_insufficient_credit',
      args: { p_request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', p_balance_usd: 0 },
    });
  });

  it('inside the cooldown it does not take a read slot either', async () => {
    db.due = false;
    await dlr({ ...base, status: 'insufficient_credit' });
    expect(limiter.calls).toEqual([]);
  });

  it('never logs the phone number, and keeps a request id on one line', async () => {
    fail('insert');
    const res = await dlr({ ...base, request_id: 'r1\nsecond line', status: 'delivered' });
    expect(res.status).toBe(500);
    await dlr({ recipient: '+5355512345', status: '' });
    const all = logs.join('\n');
    expect(all).not.toContain('5355512345');
    expect(all).toContain('r1 second line');
    expect(all).not.toContain('r1\nsecond line');
  });

  it('rejects a wrong secret', async () => {
    const res = await handler(
      new Request('https://example.supabase.co/functions/v1/process-sms-dlr?secret=nope', {
        method: 'POST',
        body: new FormData(),
      }),
    );
    expect(res.status).toBe(401);
  });
});

describe.each(WAYS)('process-sms-dlr, %s: a receipt is stored once and in order (TG-152)', (_way, hasApply) => {
  const id = base.request_id;
  const first = '2026-01-01T00:00:00.000Z';
  const receipt = (status: string) => dlr({ ...base, status });
  const delivered = () => db.rows.set(id, { status: 'delivered', delivered_at: first });

  // Only Date is replaced: each receipt comes one second after the one before.
  let now = 0;
  const tick = () => {
    now += 1000;
    vi.setSystemTime(now);
    return new Date(now).toISOString();
  };
  beforeEach(() => {
    db.hasApply = hasApply;
    vi.useFakeTimers({ toFake: ['Date'] });
    now = Date.parse('2026-12-23T10:00:00Z');
    tick();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  // ── The six probes of #1958, four of them red before TG-152 ──
  it('keeps the final state when sent arrives afterwards', async () => {
    delivered();
    expect((await receipt('sent')).status).toBe(200);
    expect(db.rows.get(id)).toMatchObject({ status: 'delivered', delivered_at: first });
    expect(db.requests).not.toContain('move');
  });

  it('requests a retry when the main write fails', async () => {
    fail('insert');
    expect((await receipt('delivered')).status).toBe(500);
    expect(db.rows.has(id)).toBe(false);
  });

  it('does not treat a failed status read as a missing record', async () => {
    delivered();
    fail('read');
    const result = await receipt('sent');
    expect([result.status, db.rows.get(id)?.status]).toEqual([500, 'delivered']);
    expect(db.requests).toEqual(hasApply ? [] : ['read', 'read']);
  });

  it('does not acknowledge a failed timestamp write', async () => {
    delivered();
    fail('touch');
    expect((await receipt('sent')).status).toBe(500);
  });

  it('keeps the first timestamp on a repeated delivery', async () => {
    delivered();
    expect((await receipt('delivered')).status).toBe(200);
    expect(db.rows.get(id)?.delivered_at).toBe(first);
  });

  it('retains delivery when an older failure resumes after delivery', async () => {
    db.rows.set(id, { status: 'sent' });
    let entered!: () => void;
    let release!: () => void;
    const ready = new Promise<void>((resolve) => { entered = resolve; });
    const gate = new Promise<void>((resolve) => { release = resolve; });
    db.meanwhile = async () => { entered(); await gate; };
    const older = receipt('un_delivered');
    await ready;
    try {
      expect((await receipt('delivered')).status).toBe(200);
      expect(db.rows.get(id)?.status).toBe('delivered');
    } finally {
      release();
    }
    expect((await older).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
  });

  // ── Order ──
  it('replaces a row only with a receipt that is further along, for the 144 pairs', async () => {
    const wrong: string[] = [];
    for (const [stored, from] of RANKS) {
      for (const [came, to] of RANKS) {
        const rid = `${stored}-${came}`;
        const before: Row = {
          request_id: rid, provider: 'd7', status: stored, recipient: base.recipient, originator: 'TriciGo', msg_id: null, tag: null,
          sent_at: first, last_event_at: first, raw_dlr: { event_type: 'otp' }, ...(stored === 'delivered' ? { delivered_at: first } : {}),
        };
        db.rows.set(rid, before);
        const at = tick();
        const fields = { ...base, request_id: rid, status: came, tag: 'None' };
        const res = await dlr(fields);
        const expected = {
          ...before, msg_id: base.msg_id, tag: 'None', last_event_at: at,
          ...(to > from ? { status: came, raw_dlr: fields, ...(came === 'delivered' ? { delivered_at: at } : {}) } : {}),
        };
        if (res.status !== 200 || !isDeepStrictEqual(db.rows.get(rid), expected)) wrong.push(rid);
      }
    }
    expect(RANKS.size).toBe(12);
    expect(wrong).toEqual([]);
  });

  it('ends in the furthest state whatever the order, with the hour of the first delivery', async () => {
    const all = ['sent', 'un_delivered', 'delivered'];
    const wrong: string[] = [];
    for (const recorded of [true, false]) {
      for (const seq of all.flatMap((a) => all.flatMap((b) => all.map((c) => [a, b, c])))) {
        const rid = `${recorded ? 'send' : 'no-send'}-${seq.join('-')}`;
        if (recorded) db.rows.set(rid, { status: 'sent', sent_at: tick() });
        let firstDelivery: string | undefined;
        for (const status of seq) {
          const at = tick();
          if (status === 'delivered') firstDelivery ??= at;
          await dlr({ ...base, request_id: rid, status });
        }
        const furthest = seq.reduce((a, b) => (RANKS.get(b)! > RANKS.get(a)! ? b : a));
        const row = db.rows.get(rid)!;
        if (row.status !== furthest || row.delivered_at !== firstDelivery || !row.sent_at) wrong.push(rid);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('stores a receipt that came before the send was recorded as a whole row', async () => {
    const at = tick();
    const fields = { ...base, status: 'delivered', tag: 'None' };
    expect((await dlr(fields)).status).toBe(200);
    // sent_at is what check_sms_delivery_rate orders by: an empty one goes first for ever.
    expect(db.rows.get(id)).toEqual({
      request_id: id, provider: 'd7', status: 'delivered', recipient: base.recipient, originator: 'TriciGo', msg_id: 'm-1', tag: 'None',
      sent_at: at, delivered_at: at, last_event_at: at, raw_dlr: fields,
    });
  });

  it('a status it does not know makes a row, and the next receipt moves it on', async () => {
    expect((await receipt('weird')).status).toBe(200);
    expect(db.rows.get(id)).toMatchObject({ status: 'unknown', raw_dlr: { status: 'weird' } });
    expect((await receipt('sent')).status).toBe(200);
    expect((await receipt('weird')).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('sent');
  });

  it('a delivery that had lost its state gets it back with its first hour', async () => {
    // What the webhook left before TG-152, until 00810 corrects it.
    db.rows.set(id, { status: 'sent', delivered_at: first });
    await receipt('delivered');
    expect(db.rows.get(id)).toMatchObject({ status: 'delivered', delivered_at: first });
  });

  it('keeps what the send recorded and fills what it did not know', async () => {
    db.rows.set(id, { status: 'sent', recipient: '+5355512345', originator: 'TriciGo', msg_id: null });
    await dlr({ ...base, recipient: '5355512345', originator: 'other', status: 'delivered' });
    expect(db.rows.get(id)).toMatchObject({ recipient: '+5355512345', originator: 'TriciGo', msg_id: 'm-1' });
    // A late one does not replace the ids either.
    await dlr({ ...base, msg_id: 'm-2', tag: 't-1', status: 'sent' });
    await dlr({ ...base, msg_id: 'm-3', tag: 't-2', status: 'sent' });
    expect(db.rows.get(id)).toMatchObject({ status: 'delivered', msg_id: 'm-1', tag: 't-1' });
  });

  it('leaves the message of another provider alone', async () => {
    const digits: Row = { request_id: id, provider: 'digits', status: 'sent', recipient: '+5363512345' };
    db.rows.set(id, digits);
    expect((await receipt('delivered')).status).toBe(200);
    expect(db.rows.get(id)).toEqual(digits);
    expect(logs.at(-1)).toContain("status=delivered ignored: the message is not D7's");
  });

  // ── The database down at each step ──
  const FAULTS: Array<[string, DbError | 'throws']> = [
    ['an error of Postgres', { code: '57014', message: 'canceling statement due to statement timeout' }],
    ['no answer', { code: '', message: 'TypeError: fetch failed' }],
    ['a client that throws', 'throws'],
  ];
  const RECEIPTS = [
    ['of a message with no row', undefined, 'delivered', 'insert'],
    ['that moves the row', 'sent', 'delivered', 'move'],
    ['that comes late', 'delivered', 'sent', 'touch'],
  ] as const;
  const DOWN = RECEIPTS.flatMap(([what, stored, came, write]) =>
    (hasApply ? (['apply'] as const) : (['read', write] as const)).flatMap((step) =>
      FAULTS.map(([how, fault]) => [what, how, step, stored, came, fault] as const),
    ),
  );
  it.each(DOWN)('a receipt %s, %s at "%s": 500, the row as it was, and D7 can send it again', async (_what, _how, step, stored, came, fault) => {
    if (stored) db.rows.set(id, { request_id: id, status: stored, ...(stored === 'delivered' ? { delivered_at: first } : {}) });
    const before = db.rows.get(id);
    db.faults.set(step, fault);
    expect((await receipt(came)).status).toBe(500);
    expect(db.rows.get(id)).toEqual(before);
    // A second try, and no more.
    expect([...db.applied, ...db.requests.filter((r) => r === step)]).toHaveLength(2);

    db.faults.clear();
    expect((await receipt(came)).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
  });

  it.each(DOWN)('a receipt %s, %s once at "%s": the second try stores it', async (_what, _how, step, stored, came, fault) => {
    if (stored) db.rows.set(id, { request_id: id, status: stored, ...(stored === 'delivered' ? { delivered_at: first } : {}) });
    db.faults.set(step, fault);
    db.faultsLeft = 1;
    expect((await receipt(came)).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
  });

  it('does not try twice what fails the same way every time', async () => {
    fail('insert', { code: '22P05', message: 'unsupported Unicode escape sequence' });
    expect((await receipt('delivered')).status).toBe(500);
    expect([...db.applied, ...db.requests.filter((r) => r === 'insert')]).toHaveLength(1);
  });

  it('does not store as a failure what the CHECK of the table refuses and is not one', async () => {
    db.checkRejects = new Set(['delivered', 'unknown']);
    expect((await receipt('delivered')).status).toBe(500);
    expect((await receipt('weird')).status).toBe(500);
    expect(db.rows.has(id)).toBe(false);
  });

  // ── The body and the logs ──
  it('says in the logs what it did with each receipt', async () => {
    db.checkRejects = new Set(['spam_content']);
    for (const status of ['Spam_Content', 'delivered', 'delivered', 'sent']) await receipt(status);
    const without = logs.filter((l) => l.includes('(00810) is not in the database'));
    expect(without).toHaveLength(hasApply ? 0 : 4);
    expect(logs.filter((l) => !without.includes(l)).map((l) => l.replace(`[process-sms-dlr] ${id} `, ''))).toEqual([
      '-> status=failed (spam_content not accepted yet)',
      '-> status=delivered',
      'already status=delivered',
      'keep=delivered ignored=sent raw="sent" (out-of-order DLR)',
    ]);
  });

  it('reads a receipt posted as JSON, and refuses one that says nothing', async () => {
    expect((await post(JSON.stringify({ ...base, status: 'delivered' }), 'application/json')).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
    db.rows.clear();
    for (const body of ['null', '[]', '7', '{}', '{"request_id":"x"}', '{broken']) {
      expect([body, (await post(body, 'application/json')).status]).toEqual([body, 400]);
    }
    expect(db.rows.size).toBe(0);
  });

  it('never prints the phone, whatever comes and whatever fails', async () => {
    const phone = '+5355512345';
    // The number as it is, separated, with control characters, and in full-width digits.
    const written = [phone, '+53 5551 2345', '+53/5551/2345', '+53\u20115551\u20112345', '+53\u00005551\u00072345', '５３５５５１２３４５'];
    for (const status of ['sent', 'sent', 'delivered', 'delivered', 'sent', 'weird', ...written.map((w) => `to ${w}`)]) {
      await dlr({ ...base, status });
    }
    for (const w of written) await dlr({ ...base, request_id: `msg to ${w}`, status: 'sent' });
    db.rows.set('digits', { provider: 'digits', status: 'sent', recipient: phone });
    await dlr({ ...base, request_id: 'digits', status: 'sent' });
    for (const step of ['apply', 'read'] as const) {
      db.faults.set(step, { code: '23502', message: `null value for ${phone}`, details: `Failing row contains (${phone})` });
    }
    await receipt('sent');
    // A body that is not what it says: the text of the error, or the name of the only field, is the body.
    await post(`{"recipient":${phone}}`, 'application/json');
    await post(JSON.stringify({ ...base, status: 'sent' }), 'application/x-www-form-urlencoded');
    await post(`${phone}=x&status=sent`, 'application/x-www-form-urlencoded');
    await post(`recipient ${phone}`, 'text/plain');

    // Not a part of it either: V8 quotes a window of the text around the place of the error.
    expect(logs.length).toBeGreaterThan(12);
    expect(logs.filter((l) => /5551|５５５１/.test(l))).toEqual([]);
  });
});

describe('process-sms-dlr and apply_d7_sms_receipt', () => {
  it('gives it the receipt as D7 posted it and makes no request to the table', async () => {
    const fields = { ...base, status: 'Delivered', tag: 'None' };
    await dlr(fields);
    expect(db.applied).toEqual([{ p_request_id: base.request_id, p_status: 'delivered', p_receipt: fields }]);
    expect(db.requests).toEqual([]);
  });

  it('does not go around it when it fails, also when it is a function it needs that is missing', async () => {
    for (const code of ['57014', '55P03', '42883', 'PGRST002', '']) {
      db.faults.set('apply', { code, message: 'failure' });
      expect([code, (await dlr({ ...base, status: 'delivered' })).status]).toEqual([code, 500]);
    }
    expect(db.requests).toEqual([]);
    expect(db.rows.size).toBe(0);
  });

  it('does not acknowledge an answer that does not say what happened', async () => {
    for (const odd of [null, {}, { alerted: true }]) {
      db.oddAnswer = odd;
      expect([odd, (await dlr({ ...base, status: 'delivered' })).status]).toEqual([odd, 500]);
    }
  });
});

describe('process-sms-dlr before 00810 is applied', () => {
  const id = base.request_id;
  beforeEach(() => {
    db.hasApply = false;
  });

  it('a send recorded while the receipt was making the row keeps its data and takes the receipt', async () => {
    db.meanwhile = () => {
      db.rows.set(id, { request_id: id, status: 'sent', recipient: '+5355500007', sent_at: '2026-12-23T10:00:00.000Z' });
    };
    expect((await dlr({ ...base, status: 'delivered' })).status).toBe(200);
    expect(db.rows.get(id)).toMatchObject({ status: 'delivered', recipient: '+5355500007', sent_at: '2026-12-23T10:00:00.000Z' });
    expect(db.requests).toEqual(['read', 'insert', 'read', 'move']);
  });

  it('asks for another try when the row changes under it every time', async () => {
    // Each read finds a row that is gone when the insert comes, or the other way round.
    const flip = () => {
      if (db.rows.has(id)) db.rows.delete(id);
      else db.rows.set(id, { request_id: id, status: 'sent' });
      db.meanwhile = flip;
    };
    db.meanwhile = flip;
    expect((await dlr({ ...base, status: 'delivered' })).status).toBe(500);
    expect(db.requests.filter((r) => r === 'read')).toHaveLength(8); // four rounds, twice

    db.meanwhile = null;
    expect((await dlr({ ...base, status: 'delivered' })).status).toBe(200);
    expect(db.rows.get(id)?.status).toBe('delivered');
  });
});

describe('_shared/d7-receipt', () => {
  // The newest migration that defines something, without its comment lines.
  const newestMigration = (defines: RegExp): string => {
    const folder = new URL('../../migrations/', import.meta.url);
    const files = readdirSync(folder).filter((name) => name.endsWith('.sql')).sort().reverse();
    for (const name of files) {
      const sql = readFileSync(new URL(name, folder), 'utf8').replace(/^\s*--.*$/gm, '');
      if (defines.test(sql)) return sql;
    }
    throw new Error(`no migration matches ${defines}`);
  };
  const quoted = (sql: string) => [...sql.matchAll(/'([^']+)'/g)].map((m) => m[1]);

  it('has the scale of _d7_receipt_rank in the newest migration that defines it', () => {
    const define = /FUNCTION public\._d7_receipt_rank\([\s\S]*?SELECT CASE([\s\S]*?)END;/;
    const body = newestMigration(define).match(define)![1]!;
    const scale = [...body.matchAll(/WHEN p_status (?:=|IN) ([\s\S]*?) THEN (\d+)/g)].flatMap((when) =>
      quoted(when[1]!).map((status) => [status, Number(when[2])]),
    );
    // Both ways: a status only in one of them fails.
    expect(Object.fromEntries(RECEIPT_RANKS)).toEqual(Object.fromEntries(scale));
    expect([...RECEIPT_RANKS.keys()].map(receiptStatus)).toEqual([...RECEIPT_RANKS.keys()]);
  });

  it('knows exactly the statuses that the newest CHECK of sms_deliveries accepts', () => {
    // A status added only to the CHECK would be stored as unknown, or as failed, and only a log would say it.
    const define = /ADD CONSTRAINT sms_deliveries_status_check CHECK \(status IN \(([\s\S]*?)\)\)/;
    expect([...RECEIPT_RANKS.keys()].sort()).toEqual(quoted(newestMigration(define).match(define)![1]!).sort());
  });

  it('takes any other text as unknown', () => {
    for (const raw of ['', 'constructor', '__proto__', 'toString', 'delivered ', 'un-delivered']) {
      expect([raw, receiptStatus(raw)]).toEqual([raw, 'unknown']);
    }
    expect(receiptRank('on_hold')).toBe(0);
  });
});
