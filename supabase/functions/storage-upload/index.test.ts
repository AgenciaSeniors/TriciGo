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
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  type Filters = Record<string, unknown>;
  type Answer = { data: unknown; error: { message: string } | null };

  function answer(table: string, filters: Filters): Answer {
    if (table === 'users') {
      return { data: db.user && filters.id === db.user.id ? { role: db.role } : null, error: null };
    }
    if (table === 'driver_profiles') {
      const own = db.user && filters.user_id === db.user.id && db.ownProfiles.includes(String(filters.id));
      return { data: own ? { id: filters.id } : null, error: null };
    }
    if (table === 'driver_documents') {
      db.documentLookups.push(String(filters.storage_path));
      if (db.documentLookupError) return { data: null, error: db.documentLookupError };
      const rows = db.documentPaths.filter((p) => p === filters.storage_path).map((_, i) => ({ id: `doc-${i}` }));
      return { data: rows, error: null };
    }
    throw new Error(`unexpected table ${table}`);
  }

  function query(table: string) {
    const filters: Filters = {};
    const builder = {
      select: () => builder,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      limit: () => builder,
      maybeSingle: async () => answer(table, filters),
      then: (resolve: (a: Answer) => unknown, reject?: (e: unknown) => unknown) =>
        Promise.resolve()
          .then(() => answer(table, filters))
          .then(resolve, reject),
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
            upload: async (path: string, _bytes: Uint8Array, opts: UploadCall['opts']) => {
              db.uploads.push({ bucket, path, opts });
              return db.uploadError ? { data: null, error: db.uploadError } : { data: { path }, error: null };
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
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function upload(fields: { bucket: string; path: string; upsert?: boolean; type?: string }) {
  const form = new FormData();
  form.append('file', new File([new Uint8Array([1, 2, 3])], 'doc.jpg', { type: fields.type ?? 'image/jpeg' }));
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

  it('refuses it without upsert too: a missing object behind a reviewed row is not refilled', async () => {
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: false });
    expect(res.status).toBe(409);
    expect(db.uploads).toEqual([]);
  });

  it('uploads a new path with the upsert the app asked for', async () => {
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(200);
    expect(db.documentLookups).toEqual([DOC]);
    expect(db.uploads).toEqual([{ bucket: 'driver-documents', path: DOC, opts: { contentType: 'image/jpeg', upsert: true } }]);
  });

  it('lets the same-path retry rewrite the object its first attempt saved, before the row exists', async () => {
    // uploadFileFromUri retries once with the same path; the row is inserted after it returns.
    expect((await upload({ bucket: 'driver-documents', path: DOC, upsert: true })).status).toBe(200);
    expect((await upload({ bucket: 'driver-documents', path: DOC, upsert: true })).status).toBe(200);
    expect(db.uploads.map((u) => u.opts.upsert)).toEqual([true, true]);
  });

  it('uploads a new path even when an older document of the same type has a row', async () => {
    db.documentPaths = [DOC];
    const other = `driver-docs/${DP}/drivers_license/1760000000001-licencia.jpg`;
    expect((await upload({ bucket: 'driver-documents', path: other, upsert: true })).status).toBe(200);
    expect(db.uploads.map((u) => u.path)).toEqual([other]);
  });

  it.each(['admin', 'super_admin'])('lets a platform %s rewrite a path that has a row', async (role) => {
    db.role = role;
    db.ownProfiles = [];
    db.documentPaths = [DOC];
    const res = await upload({ bucket: 'driver-documents', path: DOC, upsert: true });
    expect(res.status).toBe(200);
    expect(db.uploads).toHaveLength(1);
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

  it('does not look up driver_documents for a selfie or another bucket', async () => {
    const selfie = `selfie-checks/${DP}/0c1d2e3f-0000-4000-8000-000000000001/selfie.jpg`;
    expect((await upload({ bucket: 'driver-documents', path: selfie, upsert: true })).status).toBe(200);
    expect((await upload({ bucket: 'avatars', path: `${USER_ID}/avatar.jpg`, upsert: true })).status).toBe(200);
    expect(db.documentLookups).toEqual([]);
    expect(db.uploads.map((u) => u.opts.upsert)).toEqual([true, true]);
  });
});
