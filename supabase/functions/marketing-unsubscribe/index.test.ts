import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketingToken, unsubscribeLinks } from '../_shared/marketing-unsubscribe.ts';
import { unsubscribeToken } from '../_shared/team-digest.ts';

// Runs the real handler. supabase-js writes to an in-memory users table, the DB-backed rate limiter is
// replaced, Deno is stubbed.
interface UserRow { id: string; marketing_opt_in: boolean | null; marketing_opt_in_source: string | null }
const db = vi.hoisted(() => ({
  users: [] as UserRow[],
  updates: [] as Record<string, unknown>[],
  /** What the database answers to an update, in order; null once empty. */
  errors: [] as Array<{ code: string; message: string } | null>,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => ({
      update: (change: Record<string, unknown>) => ({
        eq: (column: string, id: string) => ({
          or: (filter: string) => {
            expect([table, column, filter]).toEqual(['users', 'id', 'marketing_opt_in.is.null,marketing_opt_in.is.true']);
            db.updates.push(change);
            const error = db.errors.shift() ?? null;
            if (!error) for (const u of db.users) if (u.id === id && u.marketing_opt_in !== false) Object.assign(u, change);
            return Promise.resolve({ error });
          },
        }),
      }),
    }),
  }),
}));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: vi.fn((ms: number, cors: Record<string, string> = {}) => new Response(JSON.stringify({ error: 'Too many requests.' }), {
    status: 429, headers: { ...cors, 'Retry-After': String(Math.ceil(ms / 1000)) },
  })),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
  ALLOWED_ORIGINS: 'https://tricigo.com',
};
let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (k: string) => env[k] },
    serve: (h: (req: Request) => Promise<Response>) => { handler = h; },
  });
  await import('./index.ts');
});

const ANA = 'a1000000-0000-4000-8000-000000000001';
const BETO = 'b2000000-0000-4000-8000-000000000002';
const FN = 'https://example.supabase.co/functions/v1/marketing-unsubscribe';
let TOKEN = '';
const ana = () => db.users[0]!;

beforeEach(async () => {
  TOKEN = await marketingToken(SERVICE_KEY, ANA);
  db.users = [
    { id: ANA, marketing_opt_in: true, marketing_opt_in_source: 'signup' },
    { id: BETO, marketing_opt_in: true, marketing_opt_in_source: 'signup' },
  ];
  db.updates = [];
  db.errors = [];
  limiter.rateLimit.mockReset();
  limiter.rateLimit.mockResolvedValue({ allowed: true, remaining: 10, retryAfterMs: 0 });
});
afterEach(() => {
  delete env.MARKETING_UNSUBSCRIBE_SECRET;
  vi.restoreAllMocks();
});

const fromPage = (body: unknown) => handler(new Request(FN, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://tricigo.com' }, body: JSON.stringify(body),
}));
/** What Gmail or Yahoo send (RFC 8058): no session, no key, a form body. */
const fromMailApp = (url: string) => handler(new Request(url, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click',
}));

describe('marketing-unsubscribe', () => {
  it('turns marketing e-mail off for the account of the link, and only that one, from the page', async () => {
    const res = await fromPage({ u: ANA, t: TOKEN });
    expect([res.status, await res.json()]).toEqual([200, { ok: true }]);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://tricigo.com');
    expect(ana()).toEqual({ id: ANA, marketing_opt_in: false, marketing_opt_in_source: 'email_link' });
    expect(db.users[1]!.marketing_opt_in).toBe(true);
  });

  it('does the same for the one-click address that the e-mail headers carry', async () => {
    const links = await unsubscribeLinks({ secret: SERVICE_KEY, webOrigin: 'https://tricigo.com', supabaseUrl: env.SUPABASE_URL!, userId: ANA });
    expect((await fromMailApp(links.oneClick)).status).toBe(200);
    expect(ana().marketing_opt_in).toBe(false);
  });

  it('opened with GET changes nothing and goes on to the page, with the link in the fragment', async () => {
    const res = await handler(new Request(`${FN}?u=${ANA}&t=${TOKEN}`));
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`https://tricigo.com/correos/baja#u=${ANA}&t=${TOKEN}`);
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(db.updates).toEqual([]);
  });

  it('never puts anything but an account and a token in that address', async () => {
    const res = await handler(new Request(`${FN}?u=${encodeURIComponent('@evil.example/')}&t=x`));
    expect(res.headers.get('Location')).toBe('https://tricigo.com/correos/baja');
  });

  it('refuses the token of another account, of the team digest and of another secret', async () => {
    for (const t of [await marketingToken(SERVICE_KEY, BETO), await unsubscribeToken(SERVICE_KEY, ANA), await marketingToken('other', ANA), '0'.repeat(64)]) {
      const res = await fromPage({ u: ANA, t });
      expect([res.status, await res.json()]).toEqual([403, { error: 'bad_link' }]);
    }
    expect(db.updates).toEqual([]);
  });

  it.each([[null], [[]], [{}], [{ u: ANA }], [{ u: 1, t: 2 }], [{ u: 'x', t: 'y' }]])('refuses a malformed body: %j', async (body) => {
    expect((await fromPage(body)).status).toBe(403);
    expect(db.updates).toEqual([]);
  });

  it('counts only wrong links against the address: a mail provider unsubscribes many people from one', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: false, remaining: 0, retryAfterMs: 60_000 });
    expect((await fromPage({ u: ANA, t: TOKEN })).status).toBe(200);
    expect(limiter.rateLimit).not.toHaveBeenCalled();
    expect((await fromPage({ u: ANA, t: '0'.repeat(64) })).status).toBe(429);
    expect(limiter.rateLimit).toHaveBeenCalledTimes(1);
  });

  it('keeps the first no: a second tap does not write over it', async () => {
    ana().marketing_opt_in = false;
    expect((await fromPage({ u: ANA, t: TOKEN })).status).toBe(200);
    expect(ana().marketing_opt_in_source).toBe('signup');
  });

  it('answers the same for an account that no longer exists: it gets no e-mail either', async () => {
    db.users = [];
    expect(await (await fromPage({ u: ANA, t: TOKEN })).json()).toEqual({ ok: true });
  });

  it('without 00823 still records the choice', async () => {
    db.errors = [{ code: '23514', message: 'violates check constraint' }];
    expect((await fromPage({ u: ANA, t: TOKEN })).status).toBe(200);
    expect(db.updates).toEqual([{ marketing_opt_in: false, marketing_opt_in_source: 'email_link' }, { marketing_opt_in: false }]);
    expect(ana().marketing_opt_in).toBe(false);
  });

  it('says it failed when the choice was not saved, and logs neither the account nor the token', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.errors = [{ code: '57014', message: 'canceling statement due to statement timeout' }];
    expect((await fromPage({ u: ANA, t: TOKEN })).status).toBe(500);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(new RegExp(`${ANA}|${TOKEN}`));
  });

  it('signs with its own secret when there is one', async () => {
    env.MARKETING_UNSUBSCRIBE_SECRET = 'its-own-secret';
    expect((await fromPage({ u: ANA, t: TOKEN })).status).toBe(403);
    expect((await fromPage({ u: ANA, t: await marketingToken('its-own-secret', ANA) })).status).toBe(200);
  });

  it('takes no other method', async () => {
    expect((await handler(new Request(FN, { method: 'DELETE' }))).status).toBe(405);
    expect((await handler(new Request(FN, { method: 'OPTIONS', headers: { Origin: 'https://evil.example' } }))).headers.get('Access-Control-Allow-Origin')).toBe('');
  });
});
