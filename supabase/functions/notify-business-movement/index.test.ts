import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real notify-business-movement handler. supabase-js (esm.sh) is replaced with a fake
// client, and fetch is stubbed so the calls to Resend are observed.
//
// platform_config.business_notification_email holds several addresses separated by commas. Resend
// takes several recipients only as an array, so the alert goes to each address on its own, as the
// team's other alerts do (check-sms-balance, cron_http_post senders).

const db = vi.hoisted(() => ({ businessEmail: null as unknown }));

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
        data: [{ amount: 500, balance_after: 1500, wallet_accounts: { user_id: 'u-1', account_type: 'tricicoin' } }],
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
const resendCalls: Array<{ to: unknown; subject: string }> = [];
// Addresses Resend refuses in a test (it answers 422).
const refused = new Set<string>();

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: { body: string }) => {
    if (!String(url).startsWith('https://api.resend.com/')) throw new Error(`unexpected fetch ${url}`);
    const body = JSON.parse(init.body);
    resendCalls.push({ to: body.to, subject: body.subject });
    const to: string[] = Array.isArray(body.to) ? body.to : [body.to];
    // Like Resend: a recipient must be one address; a comma-separated string is not one.
    if (to.some((addr) => typeof addr !== 'string' || addr.includes(',') || refused.has(addr))) {
      return new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid `to` field.' }), { status: 422 });
    }
    return new Response(JSON.stringify({ id: `email-${resendCalls.length}` }), { status: 200 });
  }));
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await import('./index.ts');
});

beforeEach(() => {
  resendCalls.length = 0;
  refused.clear();
  db.businessEmail = 'ops@example.test,money@example.test, ceo@example.test';
});

const notify = () =>
  handler(
    new Request('https://example.supabase.co/functions/v1/notify-business-movement', {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction_id: 'tx-1', event_type: 'admin_adjustment' }),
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
});
