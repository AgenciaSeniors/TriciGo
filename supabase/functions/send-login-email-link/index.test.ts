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
      ilike: (key: string, value: string) => {
        // Fixtures deliberately include mixed case and literal underscore addresses.
        const literal = value.replace(/\\([%_])/g, '$1').toLowerCase();
        const row = (db.rows[table] ?? []).find(
          (r) => String(r[key]).toLowerCase() === literal,
        );
        call.filters.push(['id', row?.id ?? '__no_match__']);
        return q;
      },
      maybeSingle: async () => {
        const r = result();
        return { ...r, data: r.data[0] ?? null };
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
      auth: {
        admin: {
          generateLink: async (value: Row) => {
            db.links.push(value);
            return {
              data: {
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
});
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
        'https://example.supabase.co/auth/v1/verify?token=%61bcdef&type=magiclink',
      );
      expect(sent[0].body.template).not.toContain('evil.test');
      // TG-3: the brand orange of the apps, from brand.ts.
      expect(sent[0].body.template).toContain('background:#FF4D00');
      expect(sent[0].body.template).toContain('background:#FF4D00;color:#000000');
      expect(sent[0].body.template).not.toMatch(/#ff6a00/i);
      expect(sent[0].init.headers).toMatchObject({
        apikey: SERVICE,
        Authorization: `Bearer ${SERVICE}`,
      });
    },
  );
});
