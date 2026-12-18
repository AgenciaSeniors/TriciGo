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
      let found = rows.filter(matches);
      if (call.op === 'insert') {
        rows.push({ ...call.value });
        db.rows[table] = rows;
        found = [call.value];
      }
      if (call.op === 'update') {
        found.forEach((row) => Object.assign(row, call.value));
      }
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
      update: (value: Row) => {
        call.op = 'update';
        call.value = value;
        return q;
      },
      insert: (value: Row) => {
        call.op = 'insert';
        call.value = value;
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
  'https://example.supabase.co/functions/v1/send-sms-otp',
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
    'https://example.supabase.co/functions/v1/request-password-reset',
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
const writes = (table: string) =>
  db.queries.filter((q) => q.table === table && q.op !== 'select');

const EMAIL = 'ana@example.test';
const reset = (body: Row = { email: EMAIL }) => handler(request(body, ''));
describe('request-password-reset handler', () => {
  it('enforces the identifier budget before lookup or sending', async () => {
    blocked('pwreset:');
    await error(await reset(), 429, 'rate_limited');
    expect(limiter.rateLimit).toHaveBeenCalledWith(
      `pwreset:${EMAIL}`,
      3,
      3_600_000,
    );
    expect(db.queries).toEqual([]);
    expect(sent).toEqual([]);
  });
  it.each([null, false, true])(
    'answers identically and audits an email lookup, verified=%s',
    async (verified) => {
      if (verified !== null)
        db.rows.users = [
          {
            id: USER,
            email: EMAIL,
            full_name: 'Ana',
            email_verified_at: verified ? NOW : null,
          },
        ];
      const response = await reset();
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        channel: 'email',
      });
      expect(writes('security_audit_log').map((q) => q.value)).toEqual([
        {
          action: 'password_reset_requested',
          actor_id: verified === null ? null : USER,
          target_id: verified === null ? null : USER,
          details: { channel: 'email', identifier: EMAIL },
        },
      ]);
      expect(sent).toHaveLength(verified ? 1 : 0);
      expect(db.links).toHaveLength(verified ? 1 : 0);
      if (verified) {
        expect(db.links).toEqual([
          {
            type: 'recovery',
            email: EMAIL,
            options: { redirectTo: 'https://tricigo.com/auth/reset-password' },
          },
        ]);
        expect(sent[0].body).toEqual({
          template: 'password_reset',
          recipient_email: EMAIL,
          data: {
            full_name: 'Ana',
            reset_link:
              'https://example.supabase.co/auth/v1/verify?token=%61bcdef&type=magiclink',
          },
        });
        expect(sent[0].init.headers).toMatchObject({
          apikey: SERVICE,
          Authorization: `Bearer ${SERVICE}`,
        });
      }
    },
  );
  it.each([false, true])(
    'audits phone requests without revealing existence: %s',
    async (exists) => {
      if (exists) db.rows.users = [{ id: USER, phone: '+5355550100' }];
      const response = await reset({ phone: '+5355550100' });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        success: true,
        channel: 'phone',
      });
      expect(writes('security_audit_log')[0].value).toEqual({
        action: 'password_reset_requested',
        actor_id: exists ? USER : null,
        target_id: exists ? USER : null,
        details: { channel: 'phone', identifier: '+5355550100' },
      });
      expect(sent.map((s) => s.body)).toEqual(
        exists ? [{ phone: '+5355550100', mode: 'reset' }] : [],
      );
    },
  );
});
