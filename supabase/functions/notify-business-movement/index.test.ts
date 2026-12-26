import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real notify-business-movement handler. supabase-js (esm.sh) is replaced with a fake
// client, and fetch is stubbed so the calls to Resend are observed.
//
// platform_config.business_notification_email holds several addresses separated by commas. Resend
// takes several recipients only as an array, so the alert goes to each address on its own, as the
// team's other alerts do (check-sms-balance, cron_http_post senders).

const db = vi.hoisted(() => ({
  businessEmail: null as unknown,
  entry: { amount: 500, balance_after: 1500, account: 'tricicoin' } as { amount: number; balance_after: number; account: string } | null,
}));

const ADMIN_TX = {
  id: 'tx-1',
  type: 'adjustment',
  description: 'Ajuste de prueba',
  reference_type: 'admin_action',
  reference_id: null,
  created_by: '00000000-0000-4000-8000-0000000000a1',
  created_at: '2026-12-04T12:00:00Z',
};

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      q.select = () => q;
      q.eq = () => q;
      q.limit = async () => ({
        data: db.entry
          ? [{
              amount: db.entry.amount,
              balance_after: db.entry.balance_after,
              wallet_accounts: { user_id: 'u-1', account_type: db.entry.account },
            }]
          : [],
        error: null,
      });
      q.single = async () => {
        if (table === 'platform_config') {
          return { data: { key: 'business_notification_email', value: db.businessEmail }, error: null };
        }
        if (table === 'ledger_transactions') return { data: ADMIN_TX, error: null };
        return { data: { full_name: 'Persona de prueba', email: 'persona@example.test' }, error: null };
      };
      return q;
    },
  }),
}));

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
  RESEND_API_KEY: 're_test_not_a_key',
};

let handler: (req: Request) => Promise<Response>;
const resendCalls: Array<{ to: unknown; subject: string; html: string }> = [];
// Addresses Resend refuses in a test (it answers 422, naming the address).
const refused = new Set<string>();
// Addresses whose request throws, never answers, or answers and never finishes its body.
const unreachable = new Set<string>();
const silent = new Set<string>();
const cutBody = new Set<string>();
// What Resend already sent, by its Idempotency-Key.
const delivered = new Map<string, string>();
let errorLog: ReturnType<typeof vi.spyOn>;

/** Pending until the request is aborted, as fetch and a response body are. */
const untilAborted = (signal?: AbortSignal) =>
  new Promise<never>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)));

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string; headers: Record<string, string>; signal?: AbortSignal }) => {
    if (!String(url).startsWith('https://api.resend.com/')) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(init.body);
    resendCalls.push({ to: body.to, subject: body.subject, html: body.html });
    const to: string[] = Array.isArray(body.to) ? body.to : [body.to];
    if (unreachable.has(to[0])) throw new TypeError(`could not send to ${to[0]}`);
    if (silent.has(to[0])) return untilAborted(init.signal);
    if (cutBody.has(to[0])) return { ok: true, status: 200, json: () => untilAborted(init.signal) };
    // Like Resend: a recipient must be one address; a comma-separated string is not one.
    if (to.some((addr) => typeof addr !== 'string' || addr.includes(',') || refused.has(addr))) {
      return new Response(JSON.stringify({ name: 'validation_error', message: `Invalid recipient: ${to[0]}` }), { status: 422 });
    }
    const key = init.headers['Idempotency-Key'];
    const id = (key && delivered.get(key)) || `email-${resendCalls.length}`;
    if (key) delivered.set(key, id);
    return new Response(JSON.stringify({ id }), { status: 200 });
  }));
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('./index.ts');
});

beforeEach(() => {
  resendCalls.length = 0;
  for (const set of [refused, unreachable, silent, cutBody, delivered]) set.clear();
  errorLog.mockClear();
  db.businessEmail = 'ops@example.test,money@example.test, ceo@example.test';
  db.entry = { amount: 500, balance_after: 1500, account: 'tricicoin' };
});

const notify = (event_type = 'admin_adjustment') =>
  handler(
    new Request('https://example.supabase.co/functions/v1/notify-business-movement', {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction_id: 'tx-1', event_type }),
    }),
  );

describe('notify-business-movement', () => {
  it('sends the alert to each address of the list on its own', async () => {
    const res = await notify();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, sent: 3, failed: 0 });
    expect(resendCalls.map((c) => c.to)).toEqual([['ops@example.test'], ['money@example.test'], ['ceo@example.test']]);
    expect(new Set(resendCalls.map((c) => c.subject)).size).toBe(1);
    expect(resendCalls[0].subject).toContain('Ajuste manual admin');
  });

  it('reads a list kept as a JSON-quoted string', async () => {
    db.businessEmail = '"ops@example.test,money@example.test"';
    const res = await notify();
    expect(await res.json()).toMatchObject({ ok: true, sent: 2, failed: 0 });
    expect(resendCalls.map((c) => c.to)).toEqual([['ops@example.test'], ['money@example.test']]);
  });

  it('still reaches the others when Resend refuses one address', async () => {
    refused.add('money@example.test');
    const res = await notify();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, sent: 2, failed: 1 });
  });

  it('asked for again, it sends only what did not go out the first time', async () => {
    refused.add('money@example.test');
    expect((await (await notify()).json()).email_ids).toEqual(['email-1', 'email-3']);
    refused.clear();
    // email-1 and email-3 are the ones of before: Resend sent nothing for them.
    expect((await (await notify()).json()).email_ids).toEqual(['email-1', 'email-5', 'email-3']);
  });

  it('another event of the same movement is another alert', async () => {
    await notify();
    expect((await (await notify('recharge_approved')).json()).email_ids).toEqual(['email-4', 'email-5', 'email-6']);
  });

  it('logs which recipient failed and why, never an address', async () => {
    refused.add('ops@example.test');
    unreachable.add('money@example.test');
    const res = await notify();
    expect(await res.json()).toMatchObject({ ok: true, sent: 1, failed: 2 });
    const lines = errorLog.mock.calls.map((args: unknown[]) => JSON.stringify(args));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/#1.*422/);
    expect(lines[1]).toMatch(/#2.*network/);
    expect(lines.join()).not.toContain('@');
  });

  it.each([['never answers', silent], ['never finishes its answer', cutBody]])(
    'goes on to the next address when a request %s',
    async (_, stuck) => {
      stuck.add('ops@example.test');
      const limits: number[] = [];
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
        limits.push(ms);
        const ctrl = new AbortController();
        setTimeout(() => ctrl.abort(new DOMException('timed out', 'TimeoutError')), 20);
        return ctrl.signal;
      });
      const res = await notify();
      timeout.mockRestore();
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, sent: 2, failed: 1, email_ids: ['email-2', 'email-3'] });
      expect(limits).toEqual([10_000, 10_000, 10_000]);
      expect(JSON.stringify(errorLog.mock.calls)).toMatch(/#1.*timeout/);
    },
    1_500,
  );

  it('skips without calling Resend when every entry is malformed', async () => {
    db.businessEmail = 'ops@.example.test,ops@example..test';
    const res = await notify();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, skipped: 'no_email_configured' });
    expect(resendCalls).toEqual([]);
  });

  it('answers 500 when no address got the alert', async () => {
    refused.add('ops@example.test');
    refused.add('money@example.test');
    refused.add('ceo@example.test');
    const res = await notify();
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, error: 'send_failed', sent: 0, failed: 3 });
  });

  it('skips without calling Resend when no address is configured', async () => {
    db.businessEmail = '';
    const res = await notify();
    expect(await res.json()).toEqual({ ok: true, skipped: 'no_email_configured' });
    expect(resendCalls).toEqual([]);
  });

  // TG-469 (Eduardo, 2026-12-23): the wallet's unit is called TriciCoin, never TC.
  describe('the name of the unit', () => {
    /** The value of a row of the e-mail's table, without its tags. */
    const row = (label: string) =>
      new RegExp(`<strong>${label}</strong></td>\\s*<td[^>]*>([^<]*)</td>`).exec(resendCalls[0].html)?.[1];

    it.each(['tricicoin', 'customer_cash', 'corporate_cash', 'driver_cash', 'driver_quota'])(
      'names a movement of %s in TriciCoin',
      async (account) => {
        db.entry = { amount: 12500, balance_after: 30000, account };
        await notify();
        expect(resendCalls[0].subject).toBe('[TriciGo] Ajuste manual admin: +12,500 TriciCoin — Persona de prueba');
        expect(row('Monto')).toBe('+12,500 TriciCoin');
        expect(row('Balance nuevo')).toBe('30,000 TriciCoin');
        expect(resendCalls[0].subject + resendCalls[0].html).not.toMatch(/\bTC\b|\bTRC\b|TriciCoins/);
      },
    );

    it('keeps the sign of a debit', async () => {
      db.entry = { amount: -500, balance_after: 1000, account: 'tricicoin' };
      await notify();
      expect(resendCalls[0].subject).toContain(': -500 TriciCoin — ');
      expect(row('Monto')).toBe('-500 TriciCoin');
    });

    it('an approved top-up says TriciCoin too', async () => {
      db.entry = { amount: 12500, balance_after: 30000, account: 'customer_cash' };
      await notify('recharge_approved');
      expect(resendCalls[0].subject).toBe('[TriciGo] Recarga aprobada: +12,500 TriciCoin — Persona de prueba');
      expect(row('Monto')).toBe('+12,500 TriciCoin');
      expect(row('Balance nuevo')).toBe('30,000 TriciCoin');
    });

    it('a transaction whose account is not known stays in CUP', async () => {
      db.entry = null;
      await notify();
      expect(resendCalls[0].subject).toBe('[TriciGo] Ajuste manual admin: +0 CUP — desconocido');
      expect(row('Monto')).toBe('+0 CUP');
    });

    it('a movement of the platform account stays in CUP', async () => {
      db.entry = { amount: 12500, balance_after: 30000, account: 'platform_revenue' };
      await notify();
      expect(resendCalls[0].subject).toBe('[TriciGo] Ajuste manual admin: +12,500 CUP — Persona de prueba');
      expect(row('Monto')).toBe('+12,500 CUP');
      expect(row('Balance nuevo')).toBe('30,000 CUP');
    });
  });
});
