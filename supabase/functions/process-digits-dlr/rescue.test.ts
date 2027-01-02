import { createHmac } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A login code that a provider says it could not deliver goes out again through the other one (TG-152,
// 00887). Runs the two real webhooks, process-digits-dlr and process-sms-dlr (D7), with the real
// _shared/sms.ts and the real clients. Replaced: supabase-js, the rate limiter (a counter per key), fetch
// and Deno. Which code can go out again is the decision of claim_login_code_rescue, and which notice that
// of claim_notice_rescue (00888), checked on a real database in supabase/tests/00887 and 00888.
type Answer = { data: unknown; error: null | { code: string; message: string } };
const db = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  claim: null as unknown,
  notice: null as unknown,
  /** What apply_d7_sms_receipt says it did with the row. */
  stored: 'advanced',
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
        if (fn === 'apply_d7_sms_receipt') return { data: { outcome: db.stored, status: args.p_status }, error: null };
        if (fn === 'apply_digits_sms_receipt') return { data: { outcome: 'advanced', status: args.p_status === 2 ? 'delivered' : args.p_status === 1 ? 'sent' : 'un_delivered' }, error: null };
        const next = (answer: unknown) => (Array.isArray(answer) ? answer.shift() : answer);
        return { data: fn === 'claim_login_code_rescue' ? next(db.claim) : fn === 'claim_notice_rescue' ? next(db.notice) : null, error: null };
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
const CODE_ID = '7d4b64a3-d00e-4d06-98cc-08df63d3b0d2';
const PHONE = '+5355512345';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co', DIGITS_WEBHOOK_SECRET: SECRET, D7_WEBHOOK_SECRET: 'd7-hook', D7_API_TOKEN: 'd7-test',
  DIGITS_PUBLIC_KEY: 'public', DIGITS_SECRET_KEY: 'c3'.repeat(16),
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
};
type Handler = (req: Request) => Promise<Response>;
let digits: Handler;
let d7: Handler;
const background: Array<Promise<unknown>> = [];
const logs: string[] = [];
const fetchSpy = vi.fn();
beforeAll(async () => {
  let served: Handler;
  vi.stubGlobal('Deno', { env: { get: (k: string) => env[k] }, serve: (h: Handler) => { served = h; } });
  vi.stubGlobal('EdgeRuntime', { waitUntil: (p: Promise<unknown>) => { background.push(p); } });
  await import('./index.ts');
  digits = served!;
  await import('../process-sms-dlr/index.ts');
  d7 = served!;
});
beforeEach(() => {
  db.config = { sms_routes: { default: ['digits', 'd7'], '+536': ['digits', 'd7'] } };
  db.claim = { claimed: true, provider: 'digits', id: CODE_ID, phone: PHONE, code: '246802', expires_at: new Date(Date.now() + 580_000).toISOString() };
  db.notice = { claimed: false, reason: 'not_one_of_these' };
  db.stored = 'advanced'; db.hangs.clear(); db.fails.clear(); db.calls = []; db.inserted = [];
  limiter.full = ''; limiter.took = []; limiter.back = []; background.length = 0; logs.length = 0;
  fetchSpy.mockReset().mockImplementation(async () => new Response(JSON.stringify({ request_id: 'd7-1' }), { status: 200 }));
  vi.spyOn(globalThis, 'fetch').mockImplementation(fetchSpy);
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...a: unknown[]) => { logs.push(a.join(' ')); });
});
afterEach(() => { vi.restoreAllMocks(); expect(logs.join('\n')).not.toMatch(/55512345|246802/); });

const receipt = async (status: number) => {
  const body = JSON.stringify({ messageId: ID, reference: `tg-${ID}`, phone: PHONE, status, date: '2027-01-02T12:05:23.886307600Z' });
  const res = await digits(new Request('https://x.test/process-digits-dlr', {
    method: 'POST', body, headers: { 'X-Signature': createHmac('sha256', SECRET).update(body).digest('base64') },
  }));
  return res.status;
};
const d7Receipt = async (status: string) => (await d7(new Request('https://x.test/process-sms-dlr?secret=d7-hook', {
  method: 'POST', body: JSON.stringify({ request_id: ID, recipient: PHONE, status }), headers: { 'content-type': 'application/json' },
}))).status;
const settled = () => Promise.all(background);
const calls = (fn: string) => db.calls.filter((c) => c.fn === fn).map((c) => c.args);
const recorded = () => calls('record_login_code_rescue');
const texts = () => fetchSpy.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(String(init.body)).messages[0] }));

describe('a login code that Digits could not deliver', () => {
  it.each([3, 6])('goes out again through D7 with status %i: the same code, and the minutes it has left', async (status) => {
    expect(await receipt(status)).toBe(200);
    await settled();
    expect(calls('claim_login_code_rescue')).toEqual([{ p_request_id: ID }]);
    expect(texts()).toEqual([expect.objectContaining({
      url: 'https://api.d7networks.com/messages/v1/send', recipients: [PHONE],
      content: 'Tu código TriciGo es 246802. Vence en 9 min. No lo compartas.',
    })]);
    expect(recorded()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'd7' }]);
    // The new SMS says its code too: if it fails, the next one the person asks for does not go back to it.
    expect(db.inserted).toEqual([expect.objectContaining({
      table: 'sms_deliveries', request_id: 'd7-1', provider: 'd7', recipient: PHONE,
      code_ref: { id: CODE_ID, expires_at: (db.claim as { expires_at: string }).expires_at },
    })]);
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
    expect(recorded()).toEqual([{ p_request_id: ID, p_outcome: outcome, p_provider: null }]);
  });

  it('gives the day back when D7 refuses it, and does not go back to Digits', async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ errors: ['no route'] }), { status: 400 }));
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(limiter.back).toEqual([`otp-send-day:${PHONE} in db`]);
    expect(recorded()).toEqual([{ p_request_id: ID, p_outcome: 'refused', p_provider: 'd7' }]);
  });
});

describe('a login code that D7 could not deliver', () => {
  beforeEach(() => {
    db.config.sms_routes = { default: ['d7', 'digits'], '+536': ['digits', 'd7'] };
    db.claim = { ...(db.claim as object), provider: 'd7' };
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { id: 'digits-1' } }), { status: 200 }));
  });
  const sentTo = () => fetchSpy.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(String(init.body)) }));

  it.each(['un_delivered', 'not_reachable'])('goes out again through Digits with status %s', async (status) => {
    expect(await d7Receipt(status)).toBe(200);
    await settled();
    expect(calls('claim_login_code_rescue')).toEqual([{ p_request_id: ID }]);
    expect(sentTo()).toEqual([expect.objectContaining({ phone: PHONE, text: 'Tu código TriciGo es 246802. Vence en 9 min. No lo compartas.' })]);
    expect(recorded()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'digits' }]);
    expect(db.inserted).toEqual([expect.objectContaining({ request_id: 'digits-1', provider: 'digits', code_ref: expect.objectContaining({ id: CODE_ID }) })]);
  });

  // Digits writes the text of a code that goes to /api/Otp/Send, and says that it lasts ten minutes.
  it('says the minutes that it has left, not those of the template of Digits', async () => {
    db.claim = { ...(db.claim as object), expires_at: new Date(Date.now() + 330_000).toISOString() };
    await d7Receipt('un_delivered'); await settled();
    expect(sentTo()).toEqual([{
      url: 'https://api.totp.digits-cloud.com/api/Message/Send', phone: PHONE, reference: expect.stringMatching(/^tg-/),
      text: 'Tu código TriciGo es 246802. Vence en 5 min. No lo compartas.',
    }]);
  });

  it('goes out through Digits also for a +536 number, which Digits does reach', async () => {
    db.claim = { ...(db.claim as object), phone: '+5363555012' };
    await d7Receipt('un_delivered'); await settled();
    expect(sentTo()).toEqual([expect.objectContaining({ phone: '+5363555012' })]);
  });

  it.each(['delivered', 'sent'])('stays as it is with status %s', async (status) => {
    expect(await d7Receipt(status)).toBe(200);
    await settled();
    expect(calls('claim_login_code_rescue')).toEqual([]);
  });

  describe('and whose receipt came before the SMS was written down', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
    afterEach(() => { vi.useRealTimers(); });
    const notYet = { claimed: false, reason: 'not_written_yet' };

    // What the receipt did with the row does not matter: one that said 'sent' may have made it before.
    it.each(['created', 'advanced'])('goes out once, as soon as its row says which code it carried (%s)', async (stored) => {
      db.stored = stored;
      db.claim = [notYet, notYet, db.claim];
      expect(await d7Receipt('un_delivered')).toBe(200);
      await vi.advanceTimersByTimeAsync(7_000); await settled();
      expect(calls('claim_login_code_rescue')).toHaveLength(3);
      expect(sentTo()).toHaveLength(1);
      expect(recorded()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'digits' }]);
    });

    it('goes out once although its receipt comes twice', async () => {
      db.claim = [notYet, notYet, db.claim, { claimed: false, reason: 'repeated' }];
      expect(await Promise.all([d7Receipt('un_delivered'), d7Receipt('un_delivered')])).toEqual([200, 200]);
      await vi.advanceTimersByTimeAsync(2_000); await settled();
      expect(calls('claim_login_code_rescue')).toHaveLength(4);
      expect(sentTo()).toHaveLength(1);
    });

    it.each([['the database has answered', 'sent_again', 2], ['a few tries', 'not_written_yet', 4]])('is not looked for again after %s', async (_what, reason, times) => {
      db.claim = [notYet, ...Array(5).fill({ claimed: false, reason })];
      await d7Receipt('un_delivered'); await vi.advanceTimersByTimeAsync(60_000); await settled();
      expect(calls('claim_login_code_rescue')).toHaveLength(times);
      expect(sentTo()).toEqual([]);
    });

    it('any other SMS that fails is looked for once, and the log says nothing', async () => {
      db.stored = 'created'; db.claim = { claimed: false, reason: 'not_a_failed_code' };
      await d7Receipt('un_delivered'); await vi.advanceTimersByTimeAsync(60_000); await settled();
      expect(calls('claim_login_code_rescue')).toHaveLength(1);
      expect(logs.join('\n')).not.toContain('rescue');
    });
  });

  it('does not make D7 wait for the other SMS', async () => {
    fetchSpy.mockImplementation(() => new Promise(() => {}));
    expect(await d7Receipt('un_delivered')).toBe(200);
    expect(background).toHaveLength(1);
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

describe('a notice that its provider could not deliver', () => {
  const TEXT = 'ALERTA SOS · TriciGo: Ana activó el botón de emergencia. Llama al 106 si es urgente.';
  beforeEach(() => {
    db.claim = { claimed: false, reason: 'not_a_failed_code' };
    db.notice = { claimed: true, provider: 'digits', phone: PHONE, body: TEXT, event_type: 'trusted_contact_share' };
  });
  afterEach(() => { expect(logs.join('\n')).not.toContain('Ana'); });
  const written = () => calls('record_notice_rescue');
  const nowhere = (outcome: string) => [{ p_request_id: ID, p_outcome: outcome, p_provider: null, p_new_request_id: null }];

  it('goes out again through D7 when Digits fails: the same text, and it is no code', async () => {
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(calls('claim_notice_rescue')).toEqual([{ p_request_id: ID }]);
    expect(texts()).toEqual([expect.objectContaining({ url: 'https://api.d7networks.com/messages/v1/send', recipients: [PHONE], content: TEXT })]);
    expect(written()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'd7', p_new_request_id: 'd7-1' }]);
    expect(db.inserted).toEqual([expect.objectContaining({ request_id: 'd7-1', recipient: PHONE })]);
    expect(db.inserted[0]).not.toHaveProperty('code_ref');
    expect(recorded()).toEqual([]);
  });

  it('goes out again through Digits when D7 fails, also to a +536 number', async () => {
    db.config.sms_routes = { default: ['d7', 'digits'], '+536': ['digits', 'd7'] };
    db.notice = { ...(db.notice as object), provider: 'd7', phone: '+5363555012' };
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { id: 'digits-1' } }), { status: 200 }));
    expect(await d7Receipt('un_delivered')).toBe(200);
    await settled();
    expect(fetchSpy.mock.calls.map(([url, init]) => ({ url, ...JSON.parse(String(init.body)) }))).toEqual([
      expect.objectContaining({ url: 'https://api.totp.digits-cloud.com/api/Message/Send', phone: '+5363555012' })]);
    expect(String(fetchSpy.mock.calls[0]![1].body)).toContain('ALERTA SOS');
    expect(written()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'digits', p_new_request_id: 'digits-1' }]);
  });

  it.each([
    ['trusted_contact_share', 'sms-rescue-day'], ['trip_completed_safe', 'sms-rescue-day'], ['delivery_recipient_notify', 'sms-rescue-day'],
    ['sos_alert', 'sms-rescue-sos-day'], ['emergency_broadcast', 'sms-rescue-sos-day'],
  ])('%s counts in the day of its number for %s, and not in that of the codes', async (event_type, day) => {
    db.notice = { ...(db.notice as object), event_type };
    await receipt(6); await settled();
    expect(limiter.took).toEqual([`${day}:${PHONE} of 10`]);
    expect(limiter.back).toEqual([]);
  });

  it('an SOS goes out although the other notices of the number used their day', async () => {
    limiter.full = 'sms-rescue-day:';
    db.notice = { ...(db.notice as object), event_type: 'sos_alert' };
    await receipt(6); await settled();
    expect(texts()).toHaveLength(1);
  });

  it('the pause of the login codes does not stop it', async () => {
    db.config.sms_otp_paused = true;
    await receipt(6); await settled();
    expect(texts()).toHaveLength(1);
  });

  it.each([
    ['D7 has no credit', 'no_provider', () => Object.assign(db.config, { sms_balance_status: 'empty', sms_balance_at: new Date().toISOString() })],
    ['D7 does not deliver to the number', 'no_provider', () => { db.notice = { ...(db.notice as object), phone: '+5363555012' }; }],
    ['the table only has Digits', 'no_provider', () => { db.config.sms_routes = { default: ['digits'] }; }],
    ['the number used its day', 'day_cap', () => { limiter.full = 'sms-rescue-day:'; }],
  ])('is not sent, and that is written down, when %s', async (_why, outcome, given) => {
    given();
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(texts()).toEqual([]);
    expect(written()).toEqual(nowhere(outcome));
  });

  it('gives the day back when the other one refuses it', async () => {
    fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ errors: ['no route'] }), { status: 400 }));
    await receipt(6); await settled();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(limiter.back).toEqual([`sms-rescue-day:${PHONE} in db`]);
    expect(written()).toEqual([expect.objectContaining({ p_outcome: 'refused', p_provider: 'd7' })]);
  });

  it.each([['a campaign, or any other SMS', { claimed: false, reason: 'not_one_of_these' }], ['one that is late', { claimed: false, reason: 'too_late' }]])(
    'nothing goes out for %s', async (_what, notice) => {
      db.notice = notice;
      expect(await receipt(6)).toBe(200);
      await settled();
      expect(texts()).toEqual([]);
      expect(written()).toEqual([]);
    });

  // The row of its SMS can be there already ('advanced') or not ('created'): its message comes after it.
  it.each(['advanced', 'created'])('whose receipt came before send-sms wrote it down goes out as soon as it is there (%s)', async (stored) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      db.config.sms_routes = { default: ['d7', 'digits'] };
      db.stored = stored;
      db.claim = { claimed: false, reason: 'not_written_yet' };
      db.notice = [{ claimed: false, reason: 'not_one_of_these' }, { ...(db.notice as object), provider: 'd7' }];
      fetchSpy.mockImplementation(async () => new Response(JSON.stringify({ success: true, data: { id: 'digits-1' } }), { status: 200 }));
      expect(await d7Receipt('un_delivered')).toBe(200);
      // Up to the second look and no more: the time limit of the send runs on this clock too.
      await vi.advanceTimersByTimeAsync(2_000); await settled();
      expect(calls('claim_notice_rescue')).toHaveLength(2);
      expect(written()).toEqual([{ p_request_id: ID, p_outcome: 'sent', p_provider: 'digits', p_new_request_id: 'digits-1' }]);
    } finally { vi.useRealTimers(); }
  });

  it('a login code is never looked for among the notices', async () => {
    db.claim = { claimed: false, reason: 'sent_again' };
    await receipt(6); await settled();
    expect(calls('claim_notice_rescue')).toEqual([]);
    expect(texts()).toEqual([]);
  });

  it.each([1, 2])('stays as it is with status %i, which is not a failure', async (status) => {
    await receipt(status); await settled();
    expect(calls('claim_notice_rescue')).toEqual([]);
  });

  it('the provider gets its answer although the function of 00888 is not there', async () => {
    db.fails.add('claim_notice_rescue');
    expect(await receipt(6)).toBe(200);
    await settled();
    expect(texts()).toEqual([]);
  });
});
