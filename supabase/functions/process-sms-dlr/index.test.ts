import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real process-sms-dlr handler (TG-29, 00710). Replaced: supabase-js (esm.sh) with a
// fake client that keeps sms_deliveries rows in memory and records the RPC calls, fetch (D7's
// balance endpoint), and Deno.
interface Row {
  status: string;
  [k: string]: unknown;
}

const db = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  rpcCalls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  // TG-152: sms_delivery_merge_d7_receipt (00786). Unset: the function is missing (PGRST202) and the
  // handler takes the old read-then-upsert path. Its calls are kept apart from rpcCalls.
  merge: null as null | ((args: Record<string, unknown>) => { data: unknown; error: unknown }),
  mergeCalls: [] as Array<Record<string, unknown>>,
  rpcError: null as null | { code: string; message: string },
  // When set, the next upsert whose status is in this set fails with 23514 (the CHECK of a
  // database that does not have 00710 yet).
  checkRejects: new Set<string>(),
  upserts: [] as Row[],
  // When set, every upsert fails with this error.
  upsertError: null as null | { code: string; message: string },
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

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: async (fn: string, args?: Record<string, unknown>) => {
      if (fn === 'sms_delivery_merge_d7_receipt') {
        db.mergeCalls.push(args ?? {});
        return db.merge ? db.merge(args ?? {}) : { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
      }
      db.rpcCalls.push({ fn, args: args ?? {} });
      if (db.rpcError) return { data: null, error: db.rpcError };
      if (fn === 'sms_credit_alert_due') return { data: db.due, error: null };
      return { data: { alerted: true }, error: null };
    },
    from: (table: string) => {
      if (table !== 'sms_deliveries') throw new Error(`unexpected table ${table}`);
      return {
        select: () => ({
          eq: (_col: string, id: string) => ({
            maybeSingle: async () => {
              const row = db.rows.get(id);
              return { data: row ? { status: row.status } : null, error: null };
            },
          }),
        }),
        update: (patch: Record<string, unknown>) => ({
          eq: async (_col: string, id: string) => {
            const row = db.rows.get(id);
            if (row) db.rows.set(id, { ...row, ...patch });
            return { error: null };
          },
        }),
        upsert: async (row: Row) => {
          if (db.upsertError) return { error: db.upsertError };
          if (db.checkRejects.has(row.status)) {
            return { error: { code: '23514', message: 'violates check constraint "sms_deliveries_status_check"' } };
          }
          db.upserts.push(row);
          const id = String(row.request_id);
          db.rows.set(id, { ...(db.rows.get(id) ?? {}), ...row });
          return { error: null };
        },
      };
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

let logs: string[] = [];
beforeEach(() => {
  db.rows = new Map();
  db.rpcCalls = [];
  db.merge = null;
  db.mergeCalls = [];
  db.rpcError = null;
  db.checkRejects = new Set();
  db.upserts = [];
  db.upsertError = null;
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

const dlr = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  return handler(
    new Request('https://example.supabase.co/functions/v1/process-sms-dlr?secret=hook-secret', {
      method: 'POST',
      body: form,
    }),
  );
};

const base = { request_id: '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f', recipient: '+5355512345', originator: 'TriciGo', msg_id: 'm-1' };

describe('process-sms-dlr: D7 failure statuses', () => {
  it('acknowledges a guest acceptance receipt without recording the recipient', async () => {
    const res = await dlr({ ...base, tag: 'guest_ride_accepted', status: 'delivered' });
    expect(res.status).toBe(200);
    expect(db.upserts).toEqual([]);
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
    db.upsertError = { code: '08006', message: 'connection failure' };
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

// TG-152 release A: the merge function and the recovery hook. The recovery itself is tested in
// _shared/sms-otp-resend.test.ts; here only what the webhook persists, answers and schedules.
const recovery = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>> }));
vi.mock('../_shared/sms-otp-resend.ts', () => ({
  recoverAfterD7Failure: async (_db: unknown, input: Record<string, unknown>) => {
    recovery.calls.push(input);
    return 'recovered';
  },
  inBackground: (p: Promise<unknown>) => { void p; },
  countSmsEvent: (name: string) => console.warn(`[sms-otp] count ${name}`),
}));

describe('process-sms-dlr through sms_delivery_merge_d7_receipt (TG-152)', () => {
  const RID = '0b7c4f9e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
  beforeEach(() => {
    recovery.calls = [];
  });

  it('merges instead of read-then-upsert, with only allowlisted receipt details', async () => {
    db.merge = () => ({ data: { result: 'applied', status: 'delivered', otp_id: null }, error: null });
    const res = await dlr({ ...base, status: 'Delivered', tag: 'otp' });
    expect(res.status).toBe(200);
    expect(db.upserts).toEqual([]);
    expect(db.mergeCalls).toEqual([{
      p_request_id: RID, p_status: 'delivered', p_recipient: base.recipient, p_originator: 'TriciGo',
      p_msg_id: 'm-1', p_tag: 'otp', p_detail: { status: 'Delivered', msg_id: 'm-1', tag: 'otp' },
    }]);
  });

  it.each([['insufficient_credit'], ['un_delivered'], ['failed'], ['expired'], ['rejected']])(
    'schedules the recovery check for a linked code whose D7 attempt ended %s, also on a duplicate', async (status) => {
      db.merge = () => ({ data: { result: 'kept', status, otp_id: 'O', attempt_kind: 'first' }, error: null });
      expect((await dlr({ ...base, status })).status).toBe(200);
      expect(recovery.calls).toEqual([{ requestId: RID, otpId: 'O', status }]);
    });

  it.each([['queued'], ['sent'], ['scheduled'], ['delivered'], ['spam_content'], ['not_reachable'], ['unknown']])(
    'schedules nothing for %s', async (status) => {
      db.merge = () => ({ data: { result: 'applied', status, otp_id: 'O', attempt_kind: 'first' }, error: null });
      expect((await dlr({ ...base, status })).status).toBe(200);
      expect(recovery.calls).toEqual([]);
    });

  it('schedules nothing without a linked code (a fabricated or unbound id), and nothing for a Digits row', async () => {
    db.merge = () => ({ data: { result: 'inserted', status: 'insufficient_credit', otp_id: null }, error: null });
    expect((await dlr({ ...base, status: 'insufficient_credit' })).status).toBe(200);
    db.merge = () => ({ data: { result: 'provider_conflict', status: 'sent' }, error: null });
    expect((await dlr({ ...base, status: 'insufficient_credit' })).status).toBe(200);
    expect(recovery.calls).toEqual([]);
    expect(logs.join('\n')).toContain('count d7_receipt_provider_conflict');
  });

  it('answers 500 when the merge fails, so D7 retries, and schedules nothing', async () => {
    db.merge = () => ({ data: null, error: { code: '57014', message: 'timeout' } });
    expect((await dlr({ ...base, status: 'insufficient_credit' })).status).toBe(500);
    expect(recovery.calls).toEqual([]);
  });

  it('keeps 401 and 400 with zero writes', async () => {
    db.merge = () => ({ data: { result: 'applied', status: 'sent' }, error: null });
    const bad = await handler(new Request('https://example.supabase.co/functions/v1/process-sms-dlr?secret=nope', { method: 'POST', body: new FormData() }));
    expect(bad.status).toBe(401);
    expect((await dlr({ status: 'sent' })).status).toBe(400);
    expect(db.mergeCalls).toEqual([]);
  });
});
