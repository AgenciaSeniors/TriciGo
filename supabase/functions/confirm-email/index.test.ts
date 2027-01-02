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
  authUpdates: [] as Array<[string, Row]>,
  authError: null as { message: string } | null,
  claimLost: false,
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
        if (table === 'email_verification_tokens' && db.claimLost) found = [];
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
      is: (key: string, value: unknown) => {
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
          updateUserById: async (id: string, value: Row) => {
            db.authUpdates.push([id, value]);
            return { error: db.authError };
          },
        },
      },
    }),
  };
});

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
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
  db.authUpdates = [];
  db.authError = null;
  db.claimLost = false;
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
  return new Request('https://example.supabase.co/functions/v1/confirm-email', {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      'x-forwarded-for': '192.0.2.1',
    },
    body: JSON.stringify(body),
  });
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

const TOKEN = 'a'.repeat(64);
// SHA-256 of the literal 64-character token above, not computed by the handler.
const HASH = 'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb';
beforeEach(() => {
  db.rows.users = [
    { id: USER, email: 'Ana@Example.test', email_verified_at: null },
    { id: OTHER, email: 'other@example.test' },
  ];
  db.rows.email_verification_tokens = [
    {
      id: 'token-1',
      user_id: USER,
      email: 'ana@example.test',
      token_hash: HASH,
      expires_at: '2026-12-05T12:00:00Z',
      used_at: null,
    },
  ];
});
const confirm = (token: unknown = TOKEN) => handler(request({ token }));
describe('confirm-email handler', () => {
  it.each([undefined, '', 'not-hex', 'A'.repeat(64), 'a'.repeat(63)])(
    'rejects malformed token %s',
    async (token) => {
      await error(
        await handler(request(token === undefined ? {} : { token })),
        400,
        'invalid_token',
      );
      expect(db.authUpdates).toEqual([]);
      expect(writes('users')).toEqual([]);
    },
  );
  it.each(['missing', 'expired', 'used', 'reserved', 'changed'])(
    'rejects a %s token',
    async (kind) => {
      const row = db.rows.email_verification_tokens[0];
      if (kind === 'missing') db.rows.email_verification_tokens = [];
      if (kind === 'expired') row.expires_at = '2026-12-03T12:00:00Z';
      if (kind === 'used') row.used_at = NOW;
      if (kind === 'reserved') {
        row.email = 'phone_5355550100@tricigo.app';
        db.rows.users[0].email = row.email;
      }
      if (kind === 'changed') db.rows.users[0].email = 'changed@example.test';
      await error(await confirm(), 400, 'invalid_or_expired');
      expect(db.authUpdates).toEqual([]);
    },
  );
  it('rejects an address already taken without spending the token', async () => {
    db.authError = { message: 'Email already registered' };
    await error(await confirm(), 409, 'email_already_taken');
    expect(db.rows.email_verification_tokens[0].used_at).toBeNull();
    expect(writes('users')).toEqual([]);
  });
  it('enforces the IP limit before consuming the token', async () => {
    blocked('confirm-email:');
    await error(await confirm(), 429, 'Too many requests. Try again later.');
    expect(limiter.rateLimit).toHaveBeenCalledWith(
      'confirm-email:192.0.2.1',
      10,
      600_000,
    );
    expect(db.queries).toEqual([]);
  });
  it('writes the auth email and stamps only the exact current public email', async () => {
    const response = await confirm();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      email: 'ana@example.test',
    });
    expect(db.authUpdates).toEqual([
      [USER, { email: 'ana@example.test', email_confirm: true }],
    ]);
    expect(writes('users')).toEqual([
      expect.objectContaining({
        value: { email_verified_at: NOW },
        filters: [
          ['id', USER],
          ['email', 'Ana@Example.test'],
        ],
      }),
    ]);
    expect(db.rows.users[0].email_verified_at).toEqual(NOW);
    expect(db.rows.users[1]).not.toHaveProperty('email_verified_at');
    expect(writes('security_audit_log')[0].value).toEqual({
      action: 'email_verified',
      actor_id: USER,
      target_id: USER,
      details: { email: 'ana@example.test' },
    });
    expect(writes('email_verification_tokens')[0].filters).toEqual([
      ['id', 'token-1'],
      ['used_at', null],
    ]);
  });
  it('cannot redeem the same token twice', async () => {
    expect((await confirm()).status).toBe(200);
    await error(await confirm(), 400, 'invalid_or_expired');
    expect(db.authUpdates).toHaveLength(1);
    expect(writes('users')).toHaveLength(1);
  });
  it('does not stamp when another redemption wins the atomic claim', async () => {
    db.claimLost = true;
    await error(await confirm(), 400, 'invalid_or_expired');
    expect(writes('users')).toEqual([]);
  });
});
