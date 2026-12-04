import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real storage-upload handler. Replaced: supabase-js (imported from esm.sh, which vitest
// cannot load) with two fake clients, the caller's (auth.getUser) and the service-role one (the
// tables the handler reads and Storage), and Deno.

const USER_ID = '00000000-0000-4000-8000-0000000000aa';
const DP = '00000000-0000-4000-8000-000000000301';
const OTHER_DP = '00000000-0000-4000-8000-000000000302';
const ANON_KEY = 'sb_publishable_test';
// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const ORIGIN = 'https://admin.tricigo.com';

interface UploadCall {
  bucket: string;
  path: string;
  opts: { contentType?: string; upsert?: boolean };
}

const db = vi.hoisted(() => ({
  user: null as { id: string } | null,
  role: 'driver' as string | null,
  /** driver_profiles owned by the caller. */
  ownProfiles: [] as string[],
  /** storage_path of every driver_documents row. */
  documentPaths: [] as string[],
  documentLookupError: null as { message: string } | null,
  documentLookups: [] as string[],
  uploads: [] as UploadCall[],
  uploadError: null as { message: string; statusCode?: string } | null,
  /** What Storage holds: the first byte of each object, by `bucket/path`. */
  objects: new Map<string, number>(),
  /** Holds the next upload inside Storage until this resolves (a slow write). */
  holdNextUpload: null as Promise<void> | null,
  /** How Storage answers a taken key without upsert: HTTP 409, or HTTP 400 with statusCode "409". */
  duplicateStatus: 409 as number,
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  type Filters = Record<string, unknown>;
  type Answer = { data: unknown; error: { message: string; code?: string } | null };

  // The rows a filtered select returns, or the error it fails with.
  function rows(table: string, filters: Filters): { rows: unknown[] } | { error: { message: string } } {
    if (table === 'users') {
      return { rows: db.user && filters.id === db.user.id ? [{ role: db.role }] : [] };
    }
    if (table === 'driver_profiles') {
      const own = db.user && filters.user_id === db.user.id && db.ownProfiles.includes(String(filters.id));
      return { rows: own ? [{ id: filters.id }] : [] };
    }
    if (table === 'driver_documents') {
      db.documentLookups.push(String(filters.storage_path));
      if (db.documentLookupError) return { error: db.documentLookupError };
      return { rows: db.documentPaths.filter((p) => p === filters.storage_path).map((_, i) => ({ id: `doc-${i}` })) };
    }
    throw new Error(`unexpected table ${table}`);
  }

  // Like postgrest-js 2.108.2: awaiting the builder gives the (limited) array; maybeSingle gives
  // one object or null, and PGRST116 for two rows or more. It never throws.
  function query(table: string) {
    const filters: Filters = {};
    let limit = Infinity;
    const list = (): Answer => {
      const r = rows(table, filters);
      return 'error' in r ? { data: null, error: r.error } : { data: r.rows.slice(0, limit), error: null };
    };
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      limit: (n: number) => {
        limit = n;
        return builder;
      },
      maybeSingle: async (): Promise<Answer> => {
        const a = list();
        if (a.error) return a;
        const found = a.data as unknown[];
        if (found.length > 1) {
          return { data: null, error: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
        }
        return { data: found[0] ?? null, error: null };
      },
      then: (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve().then(list).then(resolve, reject),
    };
    return builder;
  }

  return {
    createClient: (_url: string, key: string) => {
      if (key === ANON_KEY) {
        return {
          auth: {
            getUser: async () =>
              db.user ? { data: { user: db.user }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } },
          },
        };
      }
      return {
        from: (table: string) => query(table),
        storage: {
          from: (bucket: string) => ({
            // Like Storage: without upsert a taken key is refused when the object is written (after
            // the bytes went up), not when the request arrives.
            upload: async (path: string, bytes: Uint8Array, opts: UploadCall['opts']) => {
              db.uploads.push({ bucket, path, opts });
              const hold = db.holdNextUpload;
              db.holdNextUpload = null;
              if (hold) await hold;
              if (db.uploadError) return { data: null, error: db.uploadError };
              const key = `${bucket}/${path}`;
              if (!opts.upsert && db.objects.has(key)) {
                return {
                  data: null,
                  error: { message: 'The resource already exists', status: db.duplicateStatus, statusCode: '409' },
                };
              }
              db.objects.set(key, bytes[0]);
              return { data: { path }, error: null };
            },
          }),
        },
      };
    },
  };
});

const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: ANON_KEY,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
  ALLOWED_ORIGINS: `${ORIGIN},https://tricigo.com`,
};

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', {
    env: { get: (name: string) => env[name] },
    serve: (h: typeof handler) => {
      handler = h;
    },
  });
  await import('./index.ts');
});

beforeEach(() => {
  db.user = { id: USER_ID };
  db.role = 'driver';
  db.ownProfiles = [DP];
  db.documentPaths = [];
  db.documentLookupError = null;
  db.documentLookups = [];
  db.uploads = [];
  db.uploadError = null;
  db.objects = new Map();
  db.holdNextUpload = null;
  db.duplicateStatus = 409;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function upload(fields: { bucket: string; path: string; upsert?: boolean; type?: string; byte?: number }) {
  const form = new FormData();
  const bytes = new Uint8Array([fields.byte ?? 1, 2, 3]);
  form.append('file', new File([bytes], 'doc.jpg', { type: fields.type ?? 'image/jpeg' }));
  form.append('bucket', fields.bucket);
  form.append('path', fields.path);
  if (fields.upsert !== undefined) form.append('upsert', String(fields.upsert));
  return handler(
    new Request('https://example.supabase.co/functions/v1/storage-upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer user-jwt', Origin: ORIGIN },
      body: form,
    }),
  );
}

const DOC = `driver-docs/${DP}/drivers_license/1760000000000-licencia.jpg`;

describe('storage-upload: driver documents are never rewritten once a row points at them', () => {
  it('refuses with 409 document_locked, and uploads nothing, when a row points at the path', async () => {
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('document_locked');
    expect(body.reason).toMatch(/no se puede reemplazar/);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(db.uploads).toEqual([]);
  });

  it('refuses a path that two rows point at (53 such paths in production)', async () => {
    db.documentPaths = [DOC, DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(409);
    expect(db.uploads).toEqual([]);
  });

  it('logs the refusal with the driver profile only', async () => {
    db.documentPaths = [DOC];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(warn).toHaveBeenCalledWith('[storage-upload] document_locked', DP);
  });

  it('refuses it without upsert too: a missing object behind a reviewed row is not refilled', async () => {
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: false });
    expect(res.status).toBe(409);
    expect(db.uploads).toEqual([]);
  });

  it('uploads a new path create-only, whatever upsert the app sent', async () => {
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(db.documentLookups).toEqual([DOC]);
    expect(db.uploads).toEqual([{ bucket: 'driver-documents', path: DOC, opts: { contentType: 'image/jpeg', upsert: false } }]);
    expect(db.objects.get(`driver-documents/${DOC}`)).toBe(1);
  });

  it.each([409, 400])(
    'answers the same-path retry with success and keeps what its first attempt saved (Storage HTTP %i)',
    async (status) => {
      // uploadFileFromUri retries once with the same path; the row is inserted after it returns.
      db.duplicateStatus = status;
      expect((await upload({ bucket: 'driver-documents', path: DOC, upsert: true, byte: 1 })).status).toBe(200);
      const retry = await upload({ bucket: 'driver-documents', path: DOC, upsert: true, byte: 9 });
      expect(retry.status).toBe(200);
      expect(await retry.json()).toEqual({ ok: true, existing: true });
      expect(db.uploads.map((u) => u.opts.upsert)).toEqual([false, false]);
      expect(db.objects.get(`driver-documents/${DOC}`)).toBe(1);
    },
  );

  it('keeps the registered file when a slower upload of the same key lands after it (cross-review B1)', async () => {
    // A passes the lookup (no row yet) and stalls inside Storage. B uploads the same key, its row
    // is inserted and the admin reviews it. Then A finishes: the reviewed file must stay.
    let releaseA!: () => void;
    db.holdNextUpload = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    const slow = upload({ bucket: 'driver-documents', path: DOC, upsert: true, byte: 2 });
    await vi.waitFor(() => expect(db.uploads).toHaveLength(1));
    expect((await upload({ bucket: 'driver-documents', path: DOC, upsert: true, byte: 1 })).status).toBe(200);
    db.documentPaths = [DOC];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    releaseA();
    const late = await slow;
    expect(late.status).toBe(409);
    expect((await late.json()).error).toBe('document_locked');
    expect(warn).toHaveBeenCalledWith('[storage-upload] document_locked', DP);
    expect(db.objects.get(`driver-documents/${DOC}`)).toBe(1);
    expect(db.uploads.map((u) => u.opts.upsert)).toEqual([false, false]);
  });

  it('still reports any other Storage failure as upload_failed', async () => {
    db.uploadError = { message: 'Payload too large', statusCode: '413' };
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(413);
    expect((await res.json()).error).toBe('upload_failed');
  });

  it('uploads a new path even when an older document of the same type has a row', async () => {
    db.documentPaths = [DOC];
    const other = `driver-docs/${DP}/drivers_license/1760000000001-licencia.jpg`;
    expect((await upload({ bucket: 'driver-documents', path: other, upsert: true })).status).toBe(200);
    expect(db.uploads.map((u) => u.path)).toEqual([other]);
  });

  it.each(['admin', 'super_admin'])('lets a platform %s put back a missing object behind a row', async (role) => {
    db.role = role;
    db.ownProfiles = [];
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(200);
    expect(db.uploads).toHaveLength(1);
    expect(db.objects.get(`driver-documents/${DOC}`)).toBe(1);
  });

  it.each(['admin', 'super_admin'])('does not let a platform %s rewrite the file behind a row', async (role) => {
    db.role = role;
    db.ownProfiles = [];
    db.documentPaths = [DOC];
    db.objects.set(`driver-documents/${DOC}`, 1);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true, byte: 7 });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('document_locked');
    expect(db.objects.get(`driver-documents/${DOC}`)).toBe(1);
  });

  it('refuses an operator: the panel always uploads under a new name', async () => {
    db.role = 'operator';
    db.ownProfiles = [];
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(409);
    expect(db.uploads).toEqual([]);
  });

  it('answers 503 db_error, and uploads nothing, when the lookup fails', async () => {
    db.documentLookupError = { message: 'connection failure' };
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe('db_error');
    expect(db.uploads).toEqual([]);
  });

  it("tells a stranger nothing about another driver's paths: the folder check comes first", async () => {
    const foreign = `driver-docs/${OTHER_DP}/drivers_license/1760000000000-licencia.jpg`;
    db.documentPaths = [foreign];
    const res = await upload({ bucket: 'driver-documents', path: foreign, upsert: true });
    expect(res.status).toBe(403);
    expect(db.documentLookups).toEqual([]);
    expect(db.uploads).toEqual([]);
  });

  // storage-js pastes the path into the request URL, and the URL parser rewrites it: these all
  // reach the reviewed key (or another user's folder) while the lookup saw a different string.
  it.each([
    ['a . segment', `driver-docs/${DP}/./drivers_license/1760000000000-licencia.jpg`],
    ['a trailing space', `${DOC} `],
    ['a query string', `${DOC}?x=1`],
    ['a fragment', `${DOC}#x`],
    ['a tab inside the name', DOC.replace('licencia', 'licen\tcia')],
    ['a newline inside the name', DOC.replace('licencia', 'licen\ncia')],
  ])('refuses a spelling of the reviewed key with %s, with 400 and no upload', async (_label, path) => {
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path, upsert: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_path');
    expect(db.uploads).toEqual([]);
  });

  it.each([
    ['driver-documents', `driver-docs/${DP}/.\t./${OTHER_DP}/drivers_license/1760000000000-licencia.jpg`],
    ['avatars', `${USER_ID}/.\t./00000000-0000-4000-8000-0000000000bb/avatar.jpg`],
  ])('refuses .<TAB>. out of the authorized folder in %s', async (bucket, path) => {
    const res = await upload({ bucket, path, upsert: true });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_path');
    expect(db.uploads).toEqual([]);
  });

  it('still uploads a name with inner spaces and accents', async () => {
    const path = `driver-docs/${DP}/national_id/1760000000000-Mi carné.jpg`;
    expect((await upload({ bucket: 'driver-documents', path, upsert: true })).status).toBe(200);
    expect(db.uploads.map((u) => u.path)).toEqual([path]);
  });

  it('does not look up driver_documents for a selfie or another bucket', async () => {
    const selfie = `selfie-checks/${DP}/0c1d2e3f-0000-4000-8000-000000000001/selfie.jpg`;
    expect((await upload({ bucket: 'driver-documents', path: selfie, upsert: true })).status).toBe(200);
    expect((await upload({ bucket: 'avatars', path: `${USER_ID}/avatar.jpg`, upsert: true })).status).toBe(200);
    expect(db.documentLookups).toEqual([]);
    expect(db.uploads.map((u) => u.opts.upsert)).toEqual([true, true]);
  });
});
