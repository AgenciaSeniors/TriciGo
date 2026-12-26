import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Runs Deno.serve from index.ts. Only the remote client, rate limiter and fetch
// are replaced; all local shared modules run unchanged. Rows are filtered before
// reads/writes, so removing an ownership filter changes the observable result.
type Row = Record<string, unknown>;
interface Query {
  table: string;
  op: string;
  value: Row;
  filters: Array<[string, unknown]>;
  selected: string;
}
const db = vi.hoisted(() => ({
  rows: {} as Record<string, Row[]>,
  queries: [] as Query[],
  links: [] as Row[],
  /** mailable_user_emails (00635) answering an error, as with the function missing. */
  ruleDown: false,
  lookupDown: false,
  /** Held open by a test that wants the lookup to take its time. */
  lookup: null as Promise<void> | null,
  /** The account a link would open, when it is not the owner of the address. */
  linkUser: null as string | null,
  calls: [] as string[],
  lookedUp: [] as string[],
}));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: vi.fn(
    (ms: number) =>
      new Response(
        JSON.stringify({ error: 'Too many requests. Try again later.' }),
        {
          status: 429,
          headers: { 'Retry-After': String(Math.ceil(ms / 1000)) },
        },
      ),
  ),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    const call: Query = {
      table,
      op: 'select',
      value: {},
      filters: [],
      selected: '',
    };
    const matches = (row: Row) =>
      call.filters.every(([key, value]) => row[key] === value);
    const result = () => {
      db.queries.push(structuredClone(call));
      const rows = db.rows[table] ?? [];
      const found = rows.filter(matches);
      return { data: found.map((r) => ({ ...r })), error: null };
    };
    const q = {
      select: (fields: string) => {
        call.selected = fields;
        return q;
      },
      eq: (key: string, value: unknown) => {
        call.filters.push([key, value]);
        return q;
      },
      // Like PostgREST: two rows are an error and no row, never the first one.
      maybeSingle: async () => {
        const r = result();
        return r.data.length > 1
          ? { data: null, error: { code: 'PGRST116', message: 'multiple rows returned' } }
          : { ...r, data: r.data[0] ?? null };
      },
      single: async () => {
        const r = result();
        return { ...r, data: r.data[0] ?? null };
      },
      then: (
        ok: (value: unknown) => unknown,
        fail?: (error: unknown) => unknown,
      ) => Promise.resolve().then(result).then(ok, fail),
    };
    return q;
  }
  return {
    createClient: () => ({
      from: query,
      rpc: async (fn: string, args: { p_user_ids: string[]; p_email: string; p_phone: null }) => {
        db.calls.push(fn);
        // public.lookup_auth_user_by_contact (00498): the exact address, no pattern.
        if (fn === 'lookup_auth_user_by_contact') {
          db.lookedUp.push(args.p_email);
          if (db.lookup) await db.lookup;
          if (db.lookupDown) return { data: null, error: { message: 'lookup failed' } };
          const owner = (db.rows.auth_users ?? []).find((u) => u.email === args.p_email);
          return { data: owner?.id ?? null, error: null };
        }
        // public.mailable_user_emails, the rule of 00635: confirmed with our link, or the
        // same address on a Google or Apple identity the provider verified.
        if (fn !== 'mailable_user_emails') throw new Error(`Unexpected rpc: ${fn}`);
        if (db.ruleDown) return { data: null, error: { message: 'function not found' } };
        const same = (a: unknown, b: unknown) =>
          String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
        const proven = (db.rows.users ?? []).filter((u) =>
          args.p_user_ids.includes(String(u.id))
          && (u.email_verified_at != null
            || (db.rows.identities ?? []).some((i) =>
              i.user_id === u.id
              && ['google', 'apple'].includes(String(i.provider))
              && i.email_verified === true
              && same(i.email, u.email))));
        return {
          data: proven.map((u) => ({ user_id: u.id, email: String(u.email).trim() })),
          error: null,
        };
      },
      auth: {
        admin: {
          generateLink: async (value: Row) => {
            db.links.push(value);
            const owner = (db.rows.auth_users ?? []).find((u) => u.email === value.email);
            return {
              data: {
                // Without an account for that address, GoTrue makes a new one.
                user: { id: db.linkUser ?? owner?.id ?? 'a-new-account' },
                properties: {
                  action_link:
                    'https://example.supabase.co/auth/v1/verify?token=abcdef&type=magiclink',
                },
              },
              error: null,
            };
          },
        },
      },
    }),
  };
});

const USER = '00000000-0000-4000-8000-000000000001';
// Deliberately fake key material, never a credential.
const SERVICE = 'sb_secret_TESTtestTESTtestTESTtest01';
const NOW = '2026-12-04T12:00:00.000Z';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE }),
  RESEND_API_KEY: 'test-resend',
};
let handler: (request: Request) => Promise<Response>;
const sent: Array<{ url: string; init: RequestInit; body: Row }> = [];
const unexpected: string[] = [];
const allowedFetch = new Set<string>([
  'https://example.supabase.co/functions/v1/send-email',
]);
const relay = vi.fn(async (input: string, init: RequestInit = {}) => {
  if (!allowedFetch.has(input)) {
    unexpected.push(input);
    throw new Error(`Unexpected fetch: ${input}`);
  }
  sent.push({
    url: input,
    init,
    body: init.body ? JSON.parse(String(init.body)) : {},
  });
  return new Response(
    JSON.stringify({ success: true, sid: 'sms-test', id: 'mail-test' }),
    { status: 200 },
  );
});
beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  vi.stubGlobal('fetch', relay);
  await import('./index.ts');
});
beforeEach(() => {
  db.rows = {};
  db.queries = [];
  db.links = [];
  db.ruleDown = false;
  db.lookupDown = false;
  db.lookup = null;
  db.linkUser = null;
  db.calls = [];
  db.lookedUp = [];
  sent.length = 0;
  unexpected.length = 0;
  relay.mockClear();
  limiter.rateLimit
    .mockReset()
    .mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 });
  limiter.rateLimitResponse.mockClear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});
afterAll(() => {
  vi.unstubAllGlobals();
});
function request(body: Row = {}, authorization = 'Bearer user.jwt.test') {
  return new Request(
    'https://example.supabase.co/functions/v1/send-login-email-link',
    {
      method: 'POST',
      headers: {
        Authorization: authorization,
        'Content-Type': 'application/json',
        'x-forwarded-for': '192.0.2.1',
      },
      body: JSON.stringify(body),
    },
  );
}
async function error(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: code });
}
function blocked(prefix: string) {
  limiter.rateLimit.mockImplementation(async (key: string) => ({
    allowed: !key.startsWith(prefix),
    retryAfterMs: 60_000,
  }));
}

const EMAIL = 'ana_test@example.test';
const login = (body: Row = { email: EMAIL, app: 'driver' }) =>
  handler(request(body, ''));
beforeEach(() => {
  db.rows.users = [
    {
      id: USER,
      full_name: 'Ana Pérez',
      email: 'Ana_Test@Example.test',
      email_verified_at: NOW,
    },
  ];
  db.rows.auth_users = [{ id: USER, email: EMAIL }];
});
const OTHER = '00000000-0000-4000-8000-000000000002';
/** What GoTrue keeps of a Google or Apple sign-in. */
const identity = (extra: Row = {}): Row => ({
  user_id: USER,
  provider: 'google',
  email: EMAIL,
  email_verified: true,
  ...extra,
});
/** The visible text of the e-mail, with its entities decoded. */
const mailText = () =>
  String(sent[0].body.template)
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
describe('send-login-email-link handler', () => {
  it.each(['', 'invalid', 'a@b', 'a b@example.test'])(
    'rejects invalid email %s',
    async (email) => {
      await error(await login({ email, app: 'driver' }), 400, 'invalid_email');
      expect(sent).toEqual([]);
      expect(db.links).toEqual([]);
    },
  );
  it.each([undefined, 'unknown', 'https://evil.test', '__proto__', 'constructor', 'toString', 'hasOwnProperty'])(
    'rejects unknown app %s',
    async (app) => {
      await error(await login({ email: EMAIL, app }), 400, 'invalid_app');
      expect(sent).toEqual([]);
      expect(db.links).toEqual([]);
    },
  );
  it('enforces the normalized email limit', async () => {
    blocked('login-email-link:');
    await error(
      await login({ email: 'ANA_TEST@EXAMPLE.TEST', app: 'driver' }),
      429,
      'rate_limited',
    );
    expect(limiter.rateLimit).toHaveBeenCalledWith(
      `login-email-link:${EMAIL}`,
      3,
      3_600_000,
    );
    expect(db.links).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('one connection cannot ask for a whole list of addresses: 60 an hour', async () => {
    blocked('login-email-link-ip:');
    await error(await login(), 429, 'rate_limited');
    expect(limiter.rateLimit.mock.calls).toEqual([['login-email-link-ip:192.0.2.1', 60, 3_600_000]]);
    expect(db.calls).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('a send-email that cannot be reached is in the log, without the address or the link', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    relay.mockRejectedValueOnce(new TypeError('network down'));
    expect(await (await login()).json()).toEqual({ success: true });
    const logged = log.mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('network down');
    expect(logged).not.toContain(EMAIL);
    expect(logged).not.toContain('abcdef');
  });
  it.each(['unknown', 'unverified', 'synthetic', 'verified'])(
    'hides account existence for %s addresses',
    async (kind) => {
      let email = EMAIL;
      if (kind === 'unknown') db.rows.users = [];
      if (kind === 'unverified') db.rows.users[0].email_verified_at = null;
      if (kind === 'synthetic') {
        email = 'phone_5355550100@tricigo.app';
        db.rows.users[0].email = email;
      }
      const response = await login({ email, app: 'driver' });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(sent).toHaveLength(kind === 'verified' ? 1 : 0);
      expect(db.links).toHaveLength(kind === 'verified' ? 1 : 0);
    },
  );
  it.each([
    ['driver', 'tricigo-driver://auth/callback'],
    ['client', 'tricigo://auth/callback'],
    ['web', 'https://tricigo.com/auth/callback'],
  ])(
    'uses the server redirect for %s, ignoring request redirects',
    async (app, redirectTo) => {
      const response = await login({
        email: 'ANA_TEST@EXAMPLE.TEST',
        app,
        redirectTo: 'https://evil.test',
        redirect_to: 'https://evil.test',
      });
      expect(response.status).toBe(200);
      expect(db.links).toEqual([
        { type: 'magiclink', email: EMAIL, options: { redirectTo } },
      ]);
      expect(sent).toHaveLength(1);
      expect(sent[0].body).toMatchObject({
        recipient_email: EMAIL,
        subject: 'Tu enlace para entrar a TriciGo',
      });
      expect(sent[0].body.template).toContain(
        'https://example.supabase.co/auth/v1/verify?token=%61bcdef&amp;type=magiclink',
      );
      expect(sent[0].body.template).not.toContain('evil.test');
      // TG-3: the brand orange of the apps, from brand.ts.
      expect(sent[0].body.template).toContain('bgcolor="#FF4D00"');
      expect(sent[0].body.template).toMatch(/color: #000000; text-decoration: none[^>]*>\s*Entrar a mi cuenta/);
      expect(sent[0].body.template).not.toMatch(/#ff6a00/i);
      expect(sent[0].init.headers).toMatchObject({
        apikey: SERVICE,
        Authorization: `Bearer ${SERVICE}`,
      });
    },
  );

  // Until TG-3 only the address confirmed with our own link counted. On 2026-12-24, 51 of the
  // 132 addresses that had asked for the link in 30 days were proven by Google or Apple: the
  // app told those people to check their inbox and nothing was ever sent.
  it.each(['google', 'apple'])(
    'sends it to an address the %s sign-in of that account proves',
    async (provider) => {
      db.rows.users[0].email_verified_at = null;
      db.rows.identities = [identity({ provider, email: 'ANA_test@example.TEST' })];
      expect(await (await login()).json()).toEqual({ success: true });
      expect(db.links).toHaveLength(1);
      expect(sent).toHaveLength(1);
      expect(sent[0].body.recipient_email).toBe(EMAIL);
    },
  );
  it.each([
    ['a Google identity with another address', { email: 'otra@example.test' }],
    ['an address Google did not verify', { email_verified: false }],
    ['a password identity', { provider: 'email' }],
    ['the identity of another account', { user_id: OTHER }],
  ])('sends nothing on the strength of %s', async (_what, extra) => {
    db.rows.users[0].email_verified_at = null;
    db.rows.identities = [identity(extra)];
    expect(await (await login()).json()).toEqual({ success: true });
    expect(db.links).toEqual([]);
    expect(sent).toEqual([]);
  });
  // The link opens whatever account GoTrue holds that address for, not the row we looked up.
  it.each([
    ['another account', [{ id: OTHER, email: EMAIL }, { id: USER, email: 'phone_5350000001@tricigo.app' }]],
    ['no account', [{ id: USER, email: 'phone_5350000001@tricigo.app' }]],
  ])('sends nothing when the address signs in to %s', async (_what, authUsers) => {
    db.rows.auth_users = authUsers;
    expect(await (await login()).json()).toEqual({ success: true });
    expect(db.links).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('an address two accounts carry opens the one that proved it', async () => {
    db.rows.users = [
      { id: OTHER, full_name: 'Quien la escribió', email: EMAIL, email_verified_at: null },
      { id: USER, full_name: 'Ana Pérez', email: EMAIL, email_verified_at: null },
    ];
    db.rows.auth_users.push({ id: OTHER, email: 'phone_5350000001@tricigo.app' });
    db.rows.identities = [identity()];
    await login();
    expect(db.links).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(mailText()).toContain('Hola, Ana .');
  });
  // PostgREST reads * and % in a LIKE value as "anything": the address is never a pattern.
  it.each(['*@example.test', 'a*@*.test', 'ana%@example.test', 'anaxtest@example.test', 'an\\a_test@example.test'])(
    'looks up %s to the letter',
    async (email) => {
      expect(await (await login({ email, app: 'driver' })).json()).toEqual({ success: true });
      expect(db.calls).toEqual(['lookup_auth_user_by_contact']);
      expect(db.lookedUp).toEqual([email]);
      expect(db.queries).toEqual([]);
      expect(db.links).toEqual([]);
      expect(sent).toEqual([]);
    },
  );
  it('answers before looking for the account, so the time says nothing about it', async () => {
    let release = () => {};
    db.lookup = new Promise<void>((resolve) => { release = resolve; });
    const background: Array<Promise<unknown>> = [];
    vi.stubGlobal('EdgeRuntime', { waitUntil: (work: Promise<unknown>) => { background.push(work); } });
    try {
      expect(await (await login()).json()).toEqual({ success: true });
      expect(sent).toEqual([]);
      expect(background).toHaveLength(1);
      release();
      await background[0];
      expect(sent).toHaveLength(1);
    } finally {
      vi.stubGlobal('EdgeRuntime', undefined);
    }
  });
  it('sends nothing when the link would open another account than the one checked', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.linkUser = OTHER;
    await login();
    expect(db.links).toHaveLength(1);
    expect(sent).toEqual([]);
    expect(log).toHaveBeenCalled();
  });
  it('sends nothing when the account keeps another proven address', async () => {
    db.rows.users[0].email = 'otra@example.test';
    await login();
    expect(db.links).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('sends nothing, and says so in the log, when the account cannot be looked up', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.lookupDown = true;
    expect(await (await login()).json()).toEqual({ success: true });
    expect(sent).toEqual([]);
    expect(log).toHaveBeenCalled();
  });
  it('never looks up a phone account by its placeholder address', async () => {
    db.rows.users[0].email = 'otra.cosa@tricigo.app';
    db.rows.auth_users = [{ id: USER, email: 'otra.cosa@tricigo.app' }];
    await login({ email: 'Otra.Cosa@tricigo.app', app: 'driver' });
    expect(db.calls).toEqual([]);
    expect(sent).toEqual([]);
  });
  it('sends nothing when the proven-address rule cannot be asked', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    db.ruleDown = true;
    expect(await (await login()).json()).toEqual({ success: true });
    expect(db.links).toEqual([]);
    expect(sent).toEqual([]);
    expect(log).toHaveBeenCalled();
  });
  it('an e-mail send-email refuses is in the log, without the address or the link', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    relay.mockResolvedValueOnce(new Response('{"error":"boom"}', { status: 502 }));
    expect(await (await login()).json()).toEqual({ success: true });
    expect(JSON.stringify(log.mock.calls)).toContain('502');
    expect(JSON.stringify(log.mock.calls)).not.toContain(EMAIL);
    expect(JSON.stringify(log.mock.calls)).not.toContain('abcdef');
  });
  it('the e-mail uses the shared layout and does not tell people not to reply', async () => {
    db.rows.users[0].full_name = '<b>Ana</b> Pérez';
    await login();
    const html = String(sent[0].body.template);
    expect(html).toContain('logo-email-on-orange.png');
    expect(html).not.toContain('<b>');
    expect(mailText()).toContain('Vence en 1 hora y sirve una sola vez.');
    expect(mailText()).not.toMatch(/no responder/i);
    expect(mailText()).toContain('soporte@tricigo.com');
  });
});
