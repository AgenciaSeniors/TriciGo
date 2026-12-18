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
  uploads: [] as Array<{
    bucket: string;
    path: string;
    bytes: Uint8Array;
    options: Row;
  }>,
  objects: new Map<string, Uint8Array>(),
  removed: [] as string[],
  rpcs: [] as Array<{ fn: string; args: Row }>,
  // 'missing': the RPC does not exist yet (00720 not applied); 'error': it fails.
  rpcMode: 'live' as 'live' | 'missing' | 'error',
  // Runs after the file is stored, before the URL is recorded: a status change here
  // is a change while the photo was uploading.
  onUpload: null as null | (() => void),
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
  // record_delivery_photo (00720) as the server answers it: the same checks, made
  // on the rows as they are when the RPC runs (the SQL is rehearsed in
  // supabase/tests/00720, the race included).
  async function rpc(fn: string, args: Row) {
    db.rpcs.push({ fn, args: { ...args } });
    if (db.rpcMode === 'missing' || fn !== 'record_delivery_photo') {
      return { data: null, error: { code: 'PGRST202', message: `Could not find the function public.${fn}` } };
    }
    if (db.rpcMode === 'error') {
      return { data: null, error: { code: 'XX000', message: 'boom' } };
    }
    const ride = (db.rows.rides ?? []).find((r) => r.id === args.p_ride_id);
    if (!ride) return { data: 'ride_not_found', error: null };
    const role = (db.rows.users ?? []).find((u) => u.id === args.p_user_id)?.role;
    const isAdmin = role === 'admin' || role === 'super_admin';
    const isDriver = (db.rows.driver_profiles ?? []).some(
      (d) => d.id === ride.driver_id && d.user_id === args.p_user_id,
    );
    if (!isAdmin && !isDriver) return { data: 'forbidden_not_ride_driver', error: null };
    if (ride.ride_mode !== 'cargo') return { data: 'not_a_delivery', error: null };
    const steps: Record<string, string[]> = {
      pickup: ['arrived_at_pickup'],
      delivery: ['in_progress', 'arrived_at_destination'],
    };
    if (!isAdmin && !(steps[String(args.p_phase)] ?? []).includes(String(ride.status))) {
      return { data: 'wrong_ride_status', error: null };
    }
    const call: Query = {
      table: 'delivery_details',
      op: 'update',
      value: { [`${args.p_phase}_photo_url`]: args.p_url },
      filters: [['ride_id', args.p_ride_id]],
      selected: '',
    };
    db.queries.push(structuredClone(call));
    const rows = (db.rows.delivery_details ?? []).filter((r) => r.ride_id === args.p_ride_id);
    if (rows.length === 0) return { data: 'delivery_details_not_found', error: null };
    rows.forEach((r) => Object.assign(r, call.value));
    return { data: 'ok', error: null };
  }
  return {
    createClient: () => ({
      from: query,
      rpc,
      auth: {
        getUser: async () => ({
          data: { user: db.user },
          error: db.user ? null : { message: 'bad JWT' },
        }),
      },
      storage: {
        from: (bucket: string) => ({
          upload: async (path: string, bytes: Uint8Array, options: Row) => {
            if (!options.upsert && db.objects.has(`${bucket}/${path}`)) {
              return { data: null, error: { statusCode: '409', message: 'The resource already exists' } };
            }
            db.uploads.push({
              bucket,
              path,
              bytes: new Uint8Array(bytes),
              options,
            });
            db.objects.set(`${bucket}/${path}`, new Uint8Array(bytes));
            db.onUpload?.();
            return { data: { path }, error: null };
          },
          remove: async (paths: string[]) => {
            for (const p of paths) {
              db.objects.delete(`${bucket}/${p}`);
              db.removed.push(`${bucket}/${p}`);
            }
            return { data: paths.map((name) => ({ name })), error: null };
          },
          getPublicUrl: (path: string) => ({
            data: {
              publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${path}`,
            },
          }),
        }),
      },
    }),
  };
});

const USER = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const DRIVER = '00000000-0000-4000-8000-000000000003';
const RIDE = '00000000-0000-4000-8000-000000000004';
// Deliberately fake key material, never a credential.
const SERVICE = 'sb_secret_TESTtestTESTtestTESTtest01';
const NOW = '2026-12-04T12:00:00.000Z';
// The upload id the handler adds to each file name: deterministic in tests.
const uploadId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let uploads = 0;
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
  db.uploads = [];
  db.objects.clear();
  db.removed = [];
  db.rpcs = [];
  db.rpcMode = 'live';
  db.onUpload = null;
  sent.length = 0;
  unexpected.length = 0;
  relay.mockClear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  uploads = 0;
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(
    () => uploadId(++uploads) as `${string}-${string}-${string}-${string}-${string}`,
  );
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
    'https://example.supabase.co/functions/v1/upload-delivery-photo',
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

beforeEach(() => {
  db.rows.rides = [
    { id: RIDE, driver_id: DRIVER, ride_mode: 'cargo', status: 'in_progress' },
  ];
  db.rows.driver_profiles = [{ id: DRIVER, user_id: USER }];
  db.rows.users = [{ id: USER, role: 'driver' }];
  db.rows.delivery_details = [{ ride_id: RIDE }, { ride_id: 'other-ride' }];
});
function photo(
  options: {
    phase?: string;
    type?: string;
    size?: number;
    noFile?: boolean;
    noRide?: boolean;
    auth?: string;
    length?: string;
  } = {},
) {
  const form = new FormData();
  if (!options.noFile)
    form.append(
      'file',
      new File([new Uint8Array(options.size ?? 3).fill(7)], 'photo.jpg', {
        type: options.type ?? 'image/jpeg',
      }),
    );
  if (!options.noRide) form.append('ride_id', RIDE);
  form.append('phase', options.phase ?? 'delivery');
  const headers: Record<string, string> = {
    Authorization: options.auth ?? 'Bearer user.jwt.test',
  };
  if (options.length) headers['content-length'] = options.length;
  return handler(
    new Request(
      'https://example.supabase.co/functions/v1/upload-delivery-photo',
      { method: 'POST', headers, body: form },
    ),
  );
}
describe('upload-delivery-photo handler', () => {
  it('rejects non-POST requests', async () => {
    await error(
      await handler(new Request('https://example.test', { method: 'GET' })),
      405,
      'method_not_allowed',
    );
  });
  it('requires a session', async () => {
    await error(await photo({ auth: '' }), 401, 'unauthorized');
    expect(db.uploads).toEqual([]);
  });
  it('rejects invalid sessions', async () => {
    db.user = null;
    await error(await photo(), 401, 'unauthorized');
    expect(db.uploads).toEqual([]);
  });
  it('rejects a driver who is not on the ride', async () => {
    db.rows.driver_profiles = [
      { id: DRIVER, user_id: OTHER },
      { id: 'other-driver', user_id: USER },
    ];
    await error(await photo(), 403, 'forbidden_not_ride_driver');
    expect(db.uploads).toEqual([]);
    expect(writes('delivery_details')).toEqual([]);
  });
  it.each([
    [{ phase: 'completed' }, 400, 'invalid_phase'],
    [{ type: 'image/svg+xml' }, 415, 'invalid_file_type'],
    [{ size: 8 * 1024 * 1024 + 1 }, 413, 'file_too_large'],
    [{ length: String(8 * 1024 * 1024 + 1) }, 413, 'file_too_large'],
    [{ noFile: true }, 400, 'missing_file'],
    [{ noRide: true }, 400, 'missing_ride_id'],
  ] as const)(
    'rejects invalid multipart input %j',
    async (options, status, code) => {
      await error(await photo(options), status, code);
      expect(db.uploads).toEqual([]);
      expect(writes('delivery_details')).toEqual([]);
    },
  );
  it('rejects an unknown ride', async () => {
    db.rows.rides = [];
    await error(await photo(), 404, 'ride_not_found');
    expect(db.uploads).toEqual([]);
  });
  it.each([
    ['pickup', 'arrived_at_pickup'],
    ['delivery', 'in_progress'],
  ])(
    'stores the %s photo and writes only that phase and ride',
    async (phase, status) => {
      db.rows.rides[0].status = status;
      const response = await photo({ phase });
      const path = `${RIDE}/${phase}-${RIDE}-1796385600000-${uploadId(1)}.jpg`;
      const publicUrl = `https://example.supabase.co/storage/v1/object/public/delivery-photos/${path}`;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true, publicUrl });
      expect(db.uploads).toEqual([
        {
          bucket: 'delivery-photos',
          path,
          bytes: new Uint8Array([7, 7, 7]),
          options: { contentType: 'image/jpeg', upsert: false },
        },
      ]);
      expect(db.objects.get(`delivery-photos/${path}`)).toEqual(
        new Uint8Array([7, 7, 7]),
      );
      expect(writes('delivery_details')).toEqual([
        expect.objectContaining({
          value: { [`${phase}_photo_url`]: publicUrl },
          filters: [['ride_id', RIDE]],
        }),
      ]);
      expect(db.rows.delivery_details).toEqual([
        { ride_id: RIDE, [`${phase}_photo_url`]: publicUrl },
        { ride_id: 'other-ride' },
      ]);
    },
  );
  it('rejects a ride that is not a delivery', async () => {
    db.rows.rides[0].ride_mode = 'passenger';
    await error(await photo({ phase: 'delivery' }), 409, 'not_a_delivery');
    expect(db.uploads).toEqual([]);
    expect(writes('delivery_details')).toEqual([]);
  });
  it.each([
    ['pickup', 'driver_en_route'],
    ['pickup', 'in_progress'],
    ['pickup', 'completed'],
    ['delivery', 'arrived_at_pickup'],
    ['delivery', 'completed'],
    ['delivery', 'canceled'],
  ])(
    'refuses the %s photo while the ride is %s',
    async (phase, status) => {
      db.rows.rides[0].status = status;
      await error(await photo({ phase }), 409, 'wrong_ride_status');
      expect(db.uploads).toEqual([]);
      expect(writes('delivery_details')).toEqual([]);
    },
  );
  it('takes the delivery photo at the destination', async () => {
    db.rows.rides[0].status = 'arrived_at_destination';
    const response = await photo({ phase: 'delivery' });
    expect(response.status).toBe(200);
    expect(db.uploads).toHaveLength(1);
    expect(writes('delivery_details')).toHaveLength(1);
  });
  it('lets an admin (support) upload at any step of a delivery', async () => {
    db.rows.users = [{ id: USER, role: 'admin' }];
    db.rows.driver_profiles = [];
    db.rows.rides[0].status = 'completed';
    const response = await photo({ phase: 'pickup' });
    expect(response.status).toBe(200);
    expect(writes('delivery_details')).toEqual([
      expect.objectContaining({ filters: [['ride_id', RIDE]] }),
    ]);
  });

  // 00720: the URL is recorded by record_delivery_photo, with the ride locked.
  it('records the URL through record_delivery_photo, with the ride, the phase and the caller', async () => {
    const response = await photo({ phase: 'delivery' });
    const path = `${RIDE}/delivery-${RIDE}-1796385600000-${uploadId(1)}.jpg`;
    const publicUrl = `https://example.supabase.co/storage/v1/object/public/delivery-photos/${path}`;
    expect(response.status).toBe(200);
    expect(db.rpcs).toEqual([
      {
        fn: 'record_delivery_photo',
        args: { p_ride_id: RIDE, p_phase: 'delivery', p_url: publicUrl, p_user_id: USER },
      },
    ]);
    expect(db.removed).toEqual([]);
  });

  it.each(['completed', 'canceled'])(
    'a delivery %s while the photo uploads keeps its proof, and the upload is removed',
    async (status) => {
      db.rows.delivery_details[0].delivery_photo_url = 'https://example.test/original.jpg';
      // The check before the upload sees the ride in progress; the ride moves on
      // while the file is uploading (the race the cross-review reproduced).
      db.onUpload = () => {
        db.rows.rides[0].status = status;
      };
      const response = await photo({ phase: 'delivery' });
      const path = `${RIDE}/delivery-${RIDE}-1796385600000-${uploadId(1)}.jpg`;
      await error(response, 409, 'wrong_ride_status');
      expect(writes('delivery_details')).toEqual([]);
      expect(db.rows.delivery_details[0].delivery_photo_url).toBe('https://example.test/original.jpg');
      expect(db.removed).toEqual([`delivery-photos/${path}`]);
      expect(db.objects.has(`delivery-photos/${path}`)).toBe(false);
    },
  );

  it('a refused upload removes only its own file, never another upload of the same millisecond', async () => {
    // Round 2 of the cross-review: two uploads of the same ride and phase in the
    // same millisecond used one path (upsert), so removing the refused one
    // deleted the accepted proof.
    const first = await photo({ phase: 'delivery' });
    expect(first.status).toBe(200);
    const firstPath = `${RIDE}/delivery-${RIDE}-1796385600000-${uploadId(1)}.jpg`;
    const firstUrl = `https://example.supabase.co/storage/v1/object/public/delivery-photos/${firstPath}`;
    db.onUpload = () => {
      db.rows.rides[0].status = 'completed';
    };
    await error(await photo({ phase: 'delivery' }), 409, 'wrong_ride_status');
    const secondPath = `${RIDE}/delivery-${RIDE}-1796385600000-${uploadId(2)}.jpg`;
    expect(db.uploads.map((u) => u.path)).toEqual([firstPath, secondPath]);
    expect(db.removed).toEqual([`delivery-photos/${secondPath}`]);
    expect(db.objects.has(`delivery-photos/${firstPath}`)).toBe(true);
    expect(db.rows.delivery_details[0].delivery_photo_url).toBe(firstUrl);
  });

  // Without the RPC nothing can check the step and write the URL together, so nothing is written:
  // the third round of the cross-review replaced the proof of a finished delivery this way.
  it.each(['in_progress', 'completed', 'canceled'])(
    'records nothing while the RPC is missing (the ride ends up %s), and the upload is removed',
    async (status) => {
      db.rpcMode = 'missing';
      db.rows.delivery_details[0].delivery_photo_url = 'https://example.test/original.jpg';
      db.onUpload = () => {
        db.rows.rides[0].status = status;
      };
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const response = await photo({ phase: 'delivery' });
      const path = `${RIDE}/delivery-${RIDE}-1796385600000-${uploadId(1)}.jpg`;
      await error(response, 503, 'temporarily_unavailable');
      expect(writes('delivery_details')).toEqual([]);
      expect(db.rows.delivery_details[0].delivery_photo_url).toBe('https://example.test/original.jpg');
      expect(db.removed).toEqual([`delivery-photos/${path}`]);
      expect(log).toHaveBeenCalledWith(expect.stringContaining('apply 00720'));
    },
  );

  it('an RPC error is a 500, not a recorded photo', async () => {
    db.rpcMode = 'error';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await error(await photo({ phase: 'delivery' }), 500, 'upload_failed');
    expect(writes('delivery_details')).toEqual([]);
  });
});
