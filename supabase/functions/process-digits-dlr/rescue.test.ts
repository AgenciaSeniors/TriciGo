import { createHmac } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A login code that Digits says it could not deliver goes out again through D7 (TG-152, 00887). Runs the
// real process-digits-dlr, with the real _shared/sms.ts and D7 client. Replaced: supabase-js, the
// rate limiter (a counter per key), fetch and Deno. Which code can go out again is the decision of
// claim_login_code_rescue, checked on a real database in supabase/tests/00887.
type Answer = { data: unknown; error: null | { code: string; message: string } };
const db = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  claim: null as unknown,
  /** Functions of the database that never answer, or answer an error. */
  hangs: new Set<string>(),
  fails: new Set<string>(),
  calls: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  inserted: [] as Array<Record<string, unknown>>,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  const abortable = (run: () => Promise<Answer>, hangs: boolean) => {
    let signal: AbortSignal | undefined;
    const q = {
      abortSignal: (s: AbortSignal) => { signal = s; return q; },
      then: (ok: (a: Answer) => unknown, bad?: (e: unknown) => unknown) => (hangs
        ? new Promise<Answer>((resolve) => signal?.addEventListener('abort', () => resolve({ data: null, error: { code: '20', message: 'aborted' } })))
        : run()).then(ok, bad),
    };
    return q;
  };
  return {
    createClient: () => ({
      rpc: (fn: string, args: Record<string, unknown>) => abortable(async () => {
        db.calls.push({ fn, args });
        if (db.fails.has(fn)) return { data: null, error: { code: 'PGRST202', message: 'no function' } };
        if (fn === 'apply_digits_sms_receipt') return { data: { outcome: 'advanced', status: args.p_status === 2 ? 'delivered' : args.p_status === 1 ? 'sent' : 'un_delivered' }, error: null };
        return { data: fn === 'claim_login_code_rescue' ? db.claim : null, error: null };
      }, db.hangs.has(fn)),
      from: (table: string) => {
        let key = '';
        const read = () => abortable(async () => {
          if (table !== 'platform_config') throw new Error(`unexpected ${table}`);
          return { data: key in db.config ? { value: db.config[key] } : null, error: null };
        }, false);
        const q: Record<string, unknown> = {
          select: () => q, eq: (_c: string, v: string) => { key = v; return q; }, abortSignal: () => q, maybeSingle: read,
          insert: async (row: Record<string, unknown>) => { db.inserted.push({ table, ...row }); return { error: null }; },
        };
        return q;
      },
    }),
  };
});
const limiter = vi.hoisted(() => ({ full: '', took: [] as string[], back: [] as string[] }));
vi.mock('../_shared/rate-limiter.ts', () => ({
  rateLimit: async (key: string, max: number) => {
    limiter.took.push(`${key} of ${max}`);
    return { allowed: !limiter.full || !key.startsWith(limiter.full), remaining: 0, retryAfterMs: 0, source: 'db' };
  },
  refundRateLimit: async (key: string, _ms: number, source: string) => { limiter.back.push(`${key} in ${source}`); },
}));

const SECRET = 'a1'.repeat(32);
const ID = '0f8b1c2d-3e4f-4a5b-8c6d-7e8f90a1b2c3';
const PHONE = '+5355512345';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co', DIGITS_WEBHOOK_SECRET: SECRET, D7_API_TOKEN: 'd7-test',
  DIGITS_PUBLIC_KEY: 'public', DIGITS_SECRET_KEY: 'c3'.repeat(16),
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
};
let handler: (req: Request) => Promise<Response>;
const background: Array<Promise<unknown>> = [];
const logs: string[] = [];
const fetchSpy = vi.fn();
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => { background.push(p); } });
  await import('./index.ts');
});
beforeEach(() => {
  db.config = { sms_routes: { default: ['digits', 'd7'], '+536': ['digits', 'd7'] } };
  db.claim = { claimed: true, phone: PHONE, code: '246802', expires_at: new Date(Date.now() + 580_000).toISOString() };
  db.hangs.clear(); db.fails.clear(); db.calls = []; db.inserted = [];
  limiter.full = ''; limiter.took = []; limiter.back = []; background.length = 0; logs.length = 0;
  fetchSpy.mockReset().mockImplementation(async () => new Response(JSON.stringify({ request_id: 'd7-1' }), { status: 200 }));
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy);
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')); });
});
afterEach(() => { vi.restoreAllMocks(); expect(logs.join('\n')).not.toMatch(/55512345|246802/); });

const receipt = async (status: number) => {
  const body = JSON.stringify({ messageId: ID, reference: `tg-${ID}`, phone: PHONE, status, date: '2027-01-02T12:05:23.886307600Z' });
  const res = await handler(new Request('https://x.test/process-digits-dlr', {
    method: 'POST', body, headers: { 'X-Signature': createHmac('sha256', SECRET).update(body).digest('base64') },
  }));
  return res.status;
};
const settled = () => Promise.all(background);
const calls = (fn: string) => db.calls.filter((c) => c.fn === fn).map((c) => c.args);
const recorded = () => calls('record_login_code_rescue');
const texts = () => fetchSpy.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(String(init.body)).messages[0] }));

describe('a login code that Digits could not deliver', () => {
  it.each([3, 6])('goes out again through D7 with status %i: the same code, and the minutes it has left', async (status) => {
    expect(await receipt(status)).toBe(200);
    await settled();
    expect(calls('claim_login_code_rescue')).toEqual([{ p_message_id: ID }]);
    expect(texts()).toEqual([expect.objectContaining({
      url: 'https://api.d7networks.com/messages/v1/send', recipients: [PHONE],
      content: 'Tu código TriciGo es 246802. Vence en 9 min. No lo compartas.',
    })]);
    expect(recorded()).toEqual([{ p_message_id: ID, p_outcome: 'sent', p_provider: 'd7' }]);
    expect(db.inserted).toEqual([expect.objectContaining({ table: 'sms_deliveries', request_id: 'd7-1', provider: 'd7', recipient: PHONE })]);
  });

  it('counts in the day of the number, and is not a code that the person asked for', async () => {
    await receipt(6); await settled();
    expect(limiter.took).toEqual([`otp-send-day:${PHONE} of 15`]);
    expect(limiter.back).toEqual([]);
  });

  it('of another country counts also in the day that those share', async () => {
    db.claim = { ...(db.claim as object), phone: '+12025550147' };
    await receipt(6); await settled();
    expect(limiter.took).toEqual(['otp-send-day:+12025550147 of 15', 'send-sms-otp:foreign:global of 20']);
  });

  it.each([1, 2])('stays as it is with status %i, which is not a failure', async (status) => {
    expect(await receipt(status)).toBe(200);
    await settled();
    expect(calls('claim_login_code_rescue')).toEqual([]);
    expect(texts()).toEqual([]);
  });

  it('is left alone when the database says no', async () => {
    db.claim = { claimed: false, reason: 'not_this_code' };
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(texts()).toEqual([]);
    expect(recorded()).toEqual([]);
  });

  const empty = { sms_balance_status: 'empty', sms_balance_at: new Date().toISOString() };
  it.each([
    ['D7 has no credit', 'no_provider', () => Object.assign(db.config, empty)],
    ['the table only has Digits', 'no_provider', () => { db.config.sms_routes = { default: ['digits'] }; }],
    ['the table cannot be read', 'no_provider', () => { delete db.config.sms_routes; }],
    ['D7 does not deliver to the number', 'no_provider', () => { db.claim = { ...(db.claim as object), phone: '+5363555012' }; }],
    ['the codes are paused', 'paused', () => { db.config.sms_otp_paused = true; }],
    ['the number used its day', 'day_cap', () => { limiter.full = 'otp-send-day:'; }],
  ])('is not sent, and that is written down, when %s', async (_why, outcome, given) => {
    given();
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(texts()).toEqual([]);
    expect(recorded()).toEqual([{ p_message_id: ID, p_outcome: outcome, p_provider: null }]);
  });

  it('gives the day back when D7 refuses it, and does not go back to Digits', async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ errors: ['no route'] }), { status: 400 }));
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(limiter.back).toEqual([`otp-send-day:${PHONE} in db`]);
    expect(recorded()).toEqual([{ p_message_id: ID, p_outcome: 'refused', p_provider: 'd7' }]);
  });
});

describe('the answer to Digits', () => {
  it('does not wait for the other SMS', async () => {
    fetchSpy.mockImplementation(() => new Promise(() => {}));
    expect(await receipt(6)).toBe(200);
    expect(background).toHaveLength(1);
    background.length = 0;
  });

  it('is the same when the database does not know the rescue yet (before 00887)', async () => {
    db.fails.add('claim_login_code_rescue');
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(texts()).toEqual([]);
    expect(logs.join('\n')).toContain('PGRST202');
  });

  it('comes before their 10 seconds when the database does not answer', async () => {
    db.hangs.add('apply_digits_sms_receipt');
    const from = Date.now();
    expect(await receipt(6)).toBe(500);
    expect(Date.now() - from).toBeLessThan(4_500);
  }, 12_000);
});
