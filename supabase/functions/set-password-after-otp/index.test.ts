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

// Runs Deno.serve from index.ts. Only the remote client and fetch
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
  user: null as Row | null,
  authUpdates: [] as Array<[string, Row]>,
}));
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
        getUser: async () => ({
          data: { user: db.user },
          error: db.user ? null : { message: 'bad JWT' },
        }),
        admin: {
          updateUserById: async (id: string, value: Row) => {
            db.authUpdates.push([id, value]);
            return { error: null };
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
  db.user = { id: USER, phone_confirmed_at: NOW };
  db.authUpdates = [];
  sent.length = 0;
  unexpected.length = 0;
  relay.mockClear();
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
    'https://example.supabase.co/functions/v1/set-password-after-otp',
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

const writes = (table: string) =>
  db.queries.filter((q) => q.table === table && q.op !== 'select');

const PASSWORD = 'Example123';
const setPassword = (
  body: Row = { password: PASSWORD },
  auth = 'Bearer user.jwt.test',
) => handler(request(body, auth));
describe('set-password-after-otp handler', () => {
  it('requires a Bearer session', async () => {
    await error(await setPassword({}, ''), 401, 'unauthorized');
    expect(db.authUpdates).toEqual([]);
  });
  it('rejects an invalid session', async () => {
    db.user = null;
    await error(await setPassword(), 401, 'invalid_token');
    expect(db.authUpdates).toEqual([]);
  });
  it('requires a confirmed phone', async () => {
    db.user = { id: USER, phone_confirmed_at: null };
    await error(await setPassword(), 403, 'phone_not_confirmed');
    expect(db.authUpdates).toEqual([]);
  });
  it.each([undefined, 12345678, 'Abc123', 'abcdefgh', '12345678'])(
    'rejects a weak password %s',
    async (password) => {
      await error(await setPassword({ password }), 400, 'invalid_password');
      expect(db.authUpdates).toEqual([]);
      expect(writes('users')).toEqual([]);
      expect(writes('security_audit_log')).toEqual([]);
    },
  );
  it('updates only the caller, stamps the password and audits that caller', async () => {
    db.rows.users = [
      { id: USER, password_set_at: null },
      { id: OTHER, password_set_at: null },
    ];
    const response = await setPassword({ password: PASSWORD, user_id: OTHER });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true });
    expect(db.authUpdates).toEqual([[USER, { password: PASSWORD }]]);
    expect(writes('users')).toEqual([
      expect.objectContaining({
        value: { password_set_at: NOW },
        filters: [['id', USER]],
      }),
    ]);
    expect(db.rows.users[0].password_set_at).toEqual(NOW);
    expect(db.rows.users[1].password_set_at).toBeNull();
    expect(writes('security_audit_log')[0].value).toEqual({
      action: 'password_set',
      actor_id: USER,
      target_id: USER,
      details: { method: 'post_otp' },
    });
  });
});
