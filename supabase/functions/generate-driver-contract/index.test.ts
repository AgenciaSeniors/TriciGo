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
  user: null as Row | null,
  uploads: [] as Array<{
    bucket: string;
    path: string;
    bytes: Uint8Array;
    options: Row;
  }>,
  objects: new Map<string, Uint8Array>(),
  rpcs: [] as Array<[string, Row | undefined]>,
  proven: [] as Row[],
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
    let limit = Infinity;
    const matches = (row: Row) =>
      call.filters.every(([key, value]) => row[key] === value);
    const result = () => {
      db.queries.push(structuredClone(call));
      const rows = db.rows[table] ?? [];
      let found = rows.filter(matches).slice(0, limit);
      if (call.op === 'upsert') {
        const old = rows.find((r) => r.driver_id === call.value.driver_id);
        if (old) Object.assign(old, call.value);
        else rows.push({ ...call.value });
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
      limit: (n: number) => {
        limit = n;
        return q;
      },
      update: (value: Row) => {
        call.op = 'update';
        call.value = value;
        return q;
      },
      upsert: (value: Row, _options: Row) => {
        call.op = 'upsert';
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
          getUserById: async () => ({
            data: { user: { email: 'typed@example.test' } },
            error: null,
          }),
        },
      },
      rpc: async (name: string, args?: Row) => {
        db.rpcs.push([name, args]);
        if (name === 'mailable_user_emails')
          return { data: db.proven, error: null };
        if (name === 'generate_contract_no')
          return { data: 'CTR-2026-000001', error: null };
        throw new Error(`Unexpected RPC: ${name}`);
      },
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, bytes: Uint8Array, options: Row) => {
            db.uploads.push({
              bucket,
              path,
              bytes: new Uint8Array(bytes),
              options,
            });
            db.objects.set(`${bucket}/${path}`, new Uint8Array(bytes));
            return { data: { path }, error: null };
          },
        }),
      },
    }),
  };
});

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const DRIVER = '00000000-0000-4000-8000-000000000003';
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
  'https://api.resend.com/emails',
  'https://tricigo.com/logo-wordmark.png',
  'https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans.ttf',
  'https://cdn.jsdelivr.net/npm/dejavu-fonts-ttf@2.37.3/ttf/DejaVuSans-Bold.ttf',
]);
const relay = vi.fn(async (input: string, init: RequestInit = {}) => {
  if (!allowedFetch.has(input)) {
    unexpected.push(input);
    throw new Error(`Unexpected fetch: ${input}`);
  }
  if (input !== 'https://api.resend.com/emails')
    return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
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
  db.uploads = [];
  db.objects.clear();
  db.rpcs = [];
  db.proven = [];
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
    'https://example.supabase.co/functions/v1/generate-driver-contract',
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

// The remote renderer is a deterministic transport double, not a PDF layout test.
// The real handler still builds both copies using the real contract, stamp and
// templates, uploads the renderer bytes, and attaches those same bytes to email.
vi.mock('https://esm.sh/@pdf-lib/fontkit@1.1.1?target=deno', () => ({
  default: {},
}));
vi.mock('https://esm.sh/pdf-lib@1.17.1?target=deno', () => ({
  rgb: (...channels: number[]) => channels,
  StandardFonts: { Helvetica: 'Helvetica', HelveticaBold: 'HelveticaBold' },
  PDFDocument: {
    create: async () => {
      let language = '';
      const page = {
        drawText: () => {},
        drawLine: () => {},
        drawImage: () => {},
        drawRectangle: () => {},
      };
      return {
        setTitle: () => {},
        setAuthor: () => {},
        setLanguage: (lang: string) => {
          language = lang;
        },
        registerFontkit: () => {},
        embedFont: async () => ({
          widthOfTextAtSize: (text: string, size: number) =>
            (text.length * size) / 2,
        }),
        embedPng: async () => ({ width: 100, height: 100 }),
        addPage: () => page,
        save: async () => new TextEncoder().encode(`renderer-${language}`),
      };
    },
  },
}));
beforeEach(() => {
  db.rows.driver_profiles = [
    {
      id: DRIVER,
      user_id: OTHER,
      status: 'under_review',
      terms_accepted_at: NOW,
      identity_number: '00000000000',
      address: 'Fictional test address',
      province: 'La Habana',
      municipality: 'Plaza',
      created_at: NOW,
    },
  ];
  db.rows.users = [
    { id: USER, role: 'operator' },
    {
      id: OTHER,
      role: 'driver',
      full_name: 'Test Driver',
      email: 'typed@example.test',
      phone: '+5355550100',
    },
  ];
  db.rows.vehicles = [];
  db.rows.cms_content = [
    {
      slug: 'terms',
      title_es: 'Test terms',
      body_es: 'Fixture terms only.',
      updated_at: NOW,
    },
  ];
  db.proven = [{ user_id: OTHER, email: 'proven@example.test' }];
});
const contract = (
  body: Row = { driver_id: DRIVER },
  auth = 'Bearer user.jwt.test',
) => handler(request(body, auth));
const contractWrites = () =>
  writes('driver_contracts').filter((q) => q.op === 'upsert');
describe('generate-driver-contract handler', () => {
  it('requires a service key or session', async () => {
    await error(await contract({ driver_id: DRIVER }, ''), 401, 'unauthorized');
    expect(db.uploads).toEqual([]);
  });
  it('rejects invalid sessions and forged service keys', async () => {
    db.user = null;
    await error(await contract(), 401, 'unauthorized');
    const req = request({ driver_id: DRIVER }, `Bearer ${SERVICE}forged`);
    req.headers.set('apikey', `${SERVICE}forged`);
    await error(await handler(req), 401, 'unauthorized');
    expect(db.uploads).toEqual([]);
  });
  it.each(['customer', 'driver', 'marketing', 'support', null])(
    'rejects a non-ops caller role %s',
    async (role) => {
      db.rows.users[0].role = role;
      await error(await contract(), 403, 'forbidden_admin_only');
      expect(db.uploads).toEqual([]);
    },
  );
  it('rejects an operator acting on their own profile', async () => {
    db.rows.driver_profiles[0].user_id = USER;
    await error(await contract(), 403, 'self_action');
    expect(db.uploads).toEqual([]);
  });
  it.each(['admin', 'super_admin', 'operator', 'marketing'])(
    'rejects an operator acting on staff role %s',
    async (role) => {
      db.rows.users[1].role = role;
      await error(await contract(), 403, 'target_is_staff');
      expect(db.uploads).toEqual([]);
    },
  );
  it('rejects an unknown driver', async () => {
    db.rows.driver_profiles = [];
    await error(await contract(), 404, 'driver_not_found');
    expect(db.uploads).toEqual([]);
  });
  it.each([
    'operator',
    'admin',
    'super_admin',
    'service-bearer',
    'service-apikey',
  ])('generates both copies for authorized %s', async (role) => {
    db.rows.users[0].role = role;
    const req = request(
      { driver_id: DRIVER },
      role === 'service-bearer' ? `Bearer ${SERVICE}` : 'Bearer user.jwt.test',
    );
    if (role === 'service-apikey') {
      req.headers.delete('Authorization');
      req.headers.set('apikey', SERVICE);
    }
    if (role.startsWith('service-')) db.user = null;
    const response = await handler(req);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      contract_no: 'CTR-2026-000001',
    });
    const esPath = `${OTHER}/CTR-2026-000001-es.pdf`,
      roPath = `${OTHER}/CTR-2026-000001-ro.pdf`;
    expect(db.uploads).toEqual([
      {
        bucket: 'driver-contracts',
        path: esPath,
        bytes: new TextEncoder().encode('renderer-es'),
        options: { contentType: 'application/pdf', upsert: true },
      },
      {
        bucket: 'driver-contracts',
        path: roPath,
        bytes: new TextEncoder().encode('renderer-ro'),
        options: { contentType: 'application/pdf', upsert: true },
      },
    ]);
    expect(contractWrites()[0]).toMatchObject({
      value: {
        driver_id: DRIVER,
        contract_no: 'CTR-2026-000001',
        accepted_at: NOW,
        terms_updated_at: NOW,
        pdf_es_path: esPath,
        pdf_ro_path: roPath,
      },
    });
    expect(db.rpcs).toContainEqual([
      'mailable_user_emails',
      { p_user_ids: [OTHER] },
    ]);
    expect(sent.map((s) => s.body.to)).toEqual([
      'proven@example.test',
      'soporte@tricigo.com',
    ]);
    expect(sent[0].body.attachments).toEqual([
      { filename: 'CTR-2026-000001-es.pdf', content: 'cmVuZGVyZXItZXM=' },
    ]);
    expect(sent[1].body.attachments).toEqual([
      { filename: 'CTR-2026-000001-es.pdf', content: 'cmVuZGVyZXItZXM=' },
      { filename: 'CTR-2026-000001-ro.pdf', content: 'cmVuZGVyZXItcm8=' },
    ]);
    expect(sent[0].body.html).toContain('CTR-2026-000001');
    expect(sent[0].init.headers).toMatchObject({
      Authorization: 'Bearer test-resend',
    });
  });
  it('reuses an existing contract unless force requests regeneration', async () => {
    expect((await contract()).status).toBe(200);
    const response = await contract();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      already_existed: true,
      contract_no: 'CTR-2026-000001',
    });
    expect(db.uploads).toHaveLength(2);
    expect(sent).toHaveLength(2);
    expect(contractWrites()).toHaveLength(1);
    const forced = await contract({ driver_id: DRIVER, force: true });
    expect(forced.status).toBe(200);
    expect(await forced.json()).toMatchObject({
      ok: true,
      contract_no: 'CTR-2026-000001',
    });
    expect(db.uploads).toHaveLength(4);
    expect(sent).toHaveLength(4);
    expect(contractWrites()).toHaveLength(2);
    expect(
      db.rpcs.filter(([name]) => name === 'generate_contract_no'),
    ).toHaveLength(1);
    expect(db.rows.driver_contracts).toHaveLength(1);
  });
  it.each(['unproven', 'synthetic'])(
    'does not mail a %s driver address',
    async (kind) => {
      db.proven =
        kind === 'unproven'
          ? []
          : [{ user_id: OTHER, email: 'phone_5355550100@tricigo.app' }];
      const response = await contract();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        ok: true,
        driver_email: { skipped: true },
      });
      expect(sent.map((s) => s.body.to)).toEqual(['soporte@tricigo.com']);
      expect(db.uploads).toHaveLength(2);
      expect(
        writes('driver_contracts').filter((q) => q.op === 'update')[0].value,
      ).not.toHaveProperty('emailed_driver_at');
    },
  );
});
