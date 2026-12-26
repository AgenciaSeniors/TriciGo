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
  /** The table whose reads fail. */
  down: '',
}));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  refundRateLimit: vi.fn(),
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
    // or('a.eq.true,b.eq.true'), the only form the handler uses.
    let anyTrue: string[] = [];
    const since: Array<[string, string]> = [];
    const matches = (row: Row) =>
      call.filters.every(([key, value]) => row[key] === value) &&
      since.every(([key, value]) => String(row[key]) >= value) &&
      (anyTrue.length === 0 || anyTrue.some((key) => row[key] === true));
    const result = () => {
      db.queries.push(structuredClone(call));
      if (table === db.down) return { data: null, error: { code: '57014', message: 'timeout' } };
      const rows = db.rows[table] ?? [];
      const found = rows.filter(matches).slice(0, limit);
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
      gte: (key: string, value: string) => {
        since.push([key, value]);
        return q;
      },
      or: (expr: string) => {
        anyTrue = expr.split(',').map((part) => {
          const m = /^(\w+)\.eq\.true$/.exec(part);
          if (!m) throw new Error(`Unexpected or(): ${expr}`);
          return m[1];
        });
        return q;
      },
      limit: (n: number) => {
        limit = n;
        return q;
      },
      maybeSingle: async () => {
        const r = result();
        return { ...r, data: r.data?.[0] ?? null };
      },
      single: async () => {
        const r = result();
        return { ...r, data: r.data?.[0] ?? null };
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
      },
    }),
  };
});

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const DRIVER = '00000000-0000-4000-8000-000000000003';
const RIDE = '00000000-0000-4000-8000-000000000004';
const VEHICLE = '00000000-0000-4000-8000-000000000005';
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
  db.down = '';
  sent.length = 0;
  unexpected.length = 0;
  relay.mockClear();
  limiter.rateLimit
    .mockReset()
    .mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 });
  limiter.rateLimitResponse.mockClear();
  limiter.refundRateLimit.mockReset().mockResolvedValue(undefined);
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
    'https://example.supabase.co/functions/v1/broadcast-emergency',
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

beforeEach(() => {
  allowedFetch.clear();
  allowedFetch.add('https://example.supabase.co/functions/v1/send-sms');
  db.rows.trusted_contacts = [
    { id: 'own', user_id: USER, auto_share: true, phone: '+5355550101' },
    { id: 'disabled', user_id: USER, auto_share: false, phone: '+5355550102' },
    { id: 'foreign', user_id: OTHER, auto_share: true, phone: '+5355550103' },
  ];
  db.rows.users = [
    { id: USER, full_name: 'Ana María Pérez' },
    { id: OTHER, full_name: 'Carlos Luis Gómez' },
  ];
  // 00713: the plate is the vehicle the ride records (index.vehicle.test.ts covers the rest).
  db.rows.rides = [{ id: RIDE, customer_id: USER, driver_id: DRIVER, vehicle_id: VEHICLE }];
  db.rows.driver_profiles = [{ id: DRIVER, user_id: OTHER }];
  db.rows.vehicles = [
    { id: VEHICLE, driver_id: DRIVER, is_active: true, plate_number: 'P123456' },
  ];
});
const sos = (body: Row = {}, auth = 'Bearer user.jwt.test') =>
  handler(
    request(
      {
        latitude: 23.1,
        longitude: -82.3,
        ride_id: RIDE,
        rider_name: 'REQUEST ATTACK',
        driver_name: 'REQUEST ATTACK',
        vehicle_plate: 'REQUEST ATTACK',
        phone: '+5355550199',
        user_id: OTHER,
        ...body,
      },
      auth,
    ),
  );
describe('broadcast-emergency handler', () => {
  it('skips personal contacts and the daily SMS quota for the requester of a guest ride', async () => {
    db.rows.rides[0].requester_rides_along = false;
    const response = await sos();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, contacts_notified: 0 });
    expect(db.queries.some(({ table }) => table === 'trusted_contacts')).toBe(false);
    expect(limiter.rateLimit).not.toHaveBeenCalledWith(`broadcast-emergency:day:${USER}`, 10, 86_400_000);
    expect(sent).toEqual([]);
  });

  it('requires a session', async () => {
    await error(await sos({}, ''), 401, 'Authorization required');
    expect(sent).toEqual([]);
  });
  it('rejects an invalid session', async () => {
    db.user = null;
    await error(await sos(), 401, 'Invalid session');
    expect(sent).toEqual([]);
  });
  it.each(['broadcast-emergency:000', 'broadcast-emergency:day:'])(
    'enforces the %s limit',
    async (bucket) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: new Date(NOW) });
      blocked(bucket);
      const pending = sos();
      await vi.advanceTimersByTimeAsync(37_000);
      await error(await pending, 429, 'Too many requests. Try again later.');
      expect(sent).toEqual([]);
      expect(limiter.rateLimit).toHaveBeenCalledWith(
        `broadcast-emergency:${USER}`,
        1,
        60_000,
      );
      if (bucket.includes('day:'))
        expect(limiter.rateLimit).toHaveBeenCalledWith(
          `broadcast-emergency:day:${USER}`,
          10,
          86_400_000,
        );
    },
  );
  it('sends an SOS without disclosing an unrelated ride', async () => {
    db.rows.rides[0].customer_id = 'stranger';
    const response = await sos();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      success: true,
      contacts_notified: 1,
      contacts_total: 1,
    });
    expect(sent.map((s) => s.body)).toEqual([
      {
        user_id: USER,
        phone: '+5355550101',
        event_type: 'emergency_broadcast',
        body: 'EMERGENCIA TriciGo: Ana M. necesita ayuda. Mapa: https://maps.google.com/?q=23.10000,-82.30000',
      },
    ]);
  });
  it('still goes out, without the driver, when the ride cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.down = 'rides';
    const response = await sos();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, contacts_notified: 1 });
    expect(sent.map((s) => s.body)).toEqual([
      {
        user_id: USER,
        phone: '+5355550101',
        event_type: 'emergency_broadcast',
        body: 'EMERGENCIA TriciGo: Ana M. necesita ayuda. Mapa: https://maps.google.com/?q=23.10000,-82.30000',
      },
    ]);
  });
  it('lets the person try again at once when the contacts cannot be read', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: true, retryAfterMs: 0, source: 'db' });
    db.down = 'trusted_contacts';
    expect((await sos()).status).toBe(500);
    expect(sent).toEqual([]);
    expect(limiter.refundRateLimit.mock.calls).toEqual([[`broadcast-emergency:${USER}`, 60_000, 'db']]);
  });
  it('uses database names as first name plus initial and only the caller contacts', async () => {
    const response = await sos();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      contacts_notified: 1,
      contacts_total: 1,
      results: [{ contact_id: 'own', sid: 'sms-test', ok: true }],
    });
    expect(sent.map((s) => s.body)).toEqual([
      {
        user_id: USER,
        phone: '+5355550101',
        ride_id: RIDE,
        event_type: 'emergency_broadcast',
        body: 'EMERGENCIA TriciGo: Ana M. necesita ayuda. Mapa: https://maps.google.com/?q=23.10000,-82.30000 Conductor: Carlos L. / P123456',
      },
    ]);
    expect(sent[0].init.headers).toMatchObject({
      apikey: SERVICE,
      Authorization: `Bearer ${SERVICE}`,
    });
    expect(JSON.stringify(sent)).not.toContain('REQUEST ATTACK');
  });
  it('goes out in Spanish for a language it does not know', async () => {
    const response = await sos({ locale: 'gn' } as Row);
    expect(response.status).toBe(200);
    expect(sent.map((s) => s.body.body)).toEqual([expect.stringMatching(/^EMERGENCIA TriciGo: Ana M\. necesita ayuda\./)]);
  });
  it('texts an emergency contact who does not get the rides (TG-93)', async () => {
    db.rows.trusted_contacts.push(
      { id: 'emergency', user_id: USER, auto_share: false, is_emergency: true, phone: '+5355550104' },
      { id: 'foreign-emergency', user_id: OTHER, auto_share: false, is_emergency: true, phone: '+5355550105' },
    );
    const response = await sos();
    expect(await response.json()).toMatchObject({ contacts_notified: 2, contacts_total: 2 });
    expect(sent.map((s) => s.body.phone).sort()).toEqual(['+5355550101', '+5355550104']);
  });
  it.each([
    ['without a position', { latitude: undefined, longitude: undefined }],
    ['with null', { latitude: null, longitude: null }],
    ['with 0,0 (an app that fell back to `?? 0`)', { latitude: 0, longitude: 0 }],
    ['with a position out of range', { latitude: 123, longitude: -82.3 }],
  ])('sends the SOS %s, saying the position is not known', async (_label, position) => {
    db.rows.rides[0].customer_id = 'stranger';
    db.rows.driver_profiles[0].user_id = USER;
    const response = await sos(position as Row);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, contacts_notified: 1 });
    expect(sent.map((s) => s.body.body)).toEqual([
      'EMERGENCIA TriciGo: Ana M. necesita ayuda. Ubicación no disponible.',
    ]);
  });

  it('ties the SOS of a driver to the ride, without passenger-only driver data', async () => {
    db.rows.rides[0].customer_id = 'stranger';
    db.rows.driver_profiles[0].user_id = USER;
    const response = await sos();
    expect(response.status).toBe(200);
    expect(sent[0].body.ride_id).toBe(RIDE);
    expect(sent[0].body.body).toBe(
      'EMERGENCIA TriciGo: Ana M. necesita ayuda. Mapa: https://maps.google.com/?q=23.10000,-82.30000',
    );
  });
});

// TG-499: one tap can arrive twice, and the app hears the answer to the second one.
describe('an SOS that arrives twice', () => {
  // The limiter counts by minutes of the clock: it is 12:00:30, so this one began at 12:00:00.
  const line = (over: Row = {}): Row => ({
    user_id: USER, event_type: 'emergency_broadcast', status: 'sent', phone: '+5355550101',
    created_at: '2026-12-04T12:00:02.000Z', ...over,
  });
  const second = { id: 'second', user_id: USER, auto_share: false, is_emergency: true, phone: '+5355550106' };
  const secondLine = (over: Row = {}) => line({ phone: '+5355550106', created_at: '2026-12-04T12:01:01.000Z', ...over });
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'], now: new Date('2026-12-04T12:00:30.000Z') });
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    limiter.rateLimit.mockImplementation(async (key: string) => ({
      allowed: key !== `broadcast-emergency:${USER}`, retryAfterMs: 30_000,
    }));
    db.rows.sms_log = [];
  });

  it('answers with the contacts the first one texted, and texts nobody again', async () => {
    db.rows.sms_log = [line()];
    const response = await sos();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, contacts_notified: 1, repeated: true });
    expect(sent).toEqual([]);
  });

  it('waits for every contact, also the ones that are only for emergencies', async () => {
    db.rows.trusted_contacts.push(second);
    db.rows.sms_log = [line()];
    const answered = vi.fn();
    const pending = sos().then((r) => { answered(); return r; });
    // One SMS can take half a minute: the second provider is tried when the first does not answer.
    await vi.advanceTimersByTimeAsync(31_000);
    expect(answered).not.toHaveBeenCalled();
    db.rows.sms_log.push(secondLine());
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await (await pending).json()).toMatchObject({ contacts_notified: 2 });
  });

  it('stops waiting, and says how many it knows of', async () => {
    db.rows.trusted_contacts.push(second);
    db.rows.sms_log = [line()];
    const pending = sos();
    await vi.advanceTimersByTimeAsync(37_000);
    expect(await (await pending).json()).toMatchObject({ contacts_notified: 1 });
  });

  it('counts each contact once', async () => {
    db.rows.trusted_contacts.push(second);
    db.rows.sms_log = [line(), line(), secondLine({ status: 'failed' })];
    expect(await (await sos()).json()).toMatchObject({ contacts_notified: 1 });
  });

  it.each([
    ['the SMS failed', line({ status: 'failed' })],
    ['the SMS is of the SOS of the minute before', line({ created_at: '2026-12-04T11:59:58.000Z' })],
    ['the SMS is of another person', line({ user_id: OTHER })],
    ['the SMS is of a ride', line({ event_type: 'ride_completed_contact' })],
  ])('still says that nobody was reached when %s', async (_case, row) => {
    db.rows.sms_log = [row];
    const pending = sos();
    await vi.advanceTimersByTimeAsync(37_000);
    await error(await pending, 429, 'Too many requests. Try again later.');
  });

  it('does not take the SMS of the minute before for the ones on their way', async () => {
    db.rows.sms_log = [line({ status: 'failed', created_at: '2026-12-04T11:59:58.000Z' })];
    const pending = sos();
    await vi.advanceTimersByTimeAsync(1_000);
    db.rows.sms_log.push(line({ created_at: '2026-12-04T12:00:31.000Z' }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await (await pending).json()).toMatchObject({ contacts_notified: 1 });
  });

  it('says the same as the first one when there is nobody to tell', async () => {
    db.rows.trusted_contacts = [];
    const repeated = await sos();
    limiter.rateLimit.mockResolvedValue({ allowed: true, retryAfterMs: 0 });
    const first = await sos();
    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toEqual(await first.json());
  });

  it('answers with the SMS it can see when the contacts cannot be read', async () => {
    db.rows.sms_log = [line()];
    db.down = 'trusted_contacts';
    expect(await (await sos()).json()).toMatchObject({ contacts_notified: 1 });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('contacts not read'), 'timeout');
  });

  it('keeps what it saw when a later read fails', async () => {
    db.rows.trusted_contacts.push(second);
    db.rows.sms_log = [line()];
    const pending = sos();
    await vi.advanceTimersByTimeAsync(1_000);
    db.down = 'sms_log';
    await vi.advanceTimersByTimeAsync(36_000);
    expect(await (await pending).json()).toMatchObject({ contacts_notified: 1 });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('SMS not read'), 'timeout');
  });
});
