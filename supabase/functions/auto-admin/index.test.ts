import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real auto-admin handler (driver approval, TG-4). supabase-js (esm.sh) is replaced with a
// fake that answers each table and records the writes. Fraud and incidents are off in the config.
const db = vi.hoisted(() => ({
  vehicle: null as Record<string, unknown> | null,
  docs: [] as Record<string, unknown>[],
  approveError: null as { message: string } | null,
  writes: [] as string[],
  pushes: 0,
  legacyClose: undefined as boolean | string | undefined,
  incidentReads: 0,
}));

const DRIVER = '00000000-0000-4000-8000-0000000000d1';
const CHANGE = '2026-12-01T00:00:00Z';

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    from: (table: string) => {
      let op = 'select';
      const answer = () => {
        if (op === 'update' && table === 'driver_profiles') {
          db.writes.push('approve');
          return { data: null, error: db.approveError };
        }
        if (op !== 'select') {
          db.writes.push(`${op} ${table}`);
          return { data: table === 'auto_admin_runs' ? { id: 'run' } : null, error: null };
        }
        if (table === 'incident_reports') {
          db.incidentReads++;
          return { data: [{ id: 'resolved-example' }], error: null };
        }
        if (table === 'platform_config') return { data: [
          { key: 'auto_approve_drivers_enabled', value: 'true' },
          ...(db.legacyClose === undefined ? [] : [{ key: 'auto_close_incidents_enabled', value: db.legacyClose }]),
        ], error: null };
        if (table === 'driver_profiles') return { data: [{ id: DRIVER, user_id: 'u1' }], error: null };
        if (table === 'driver_documents') return { data: db.docs, error: null };
        if (table === 'vehicles') return { data: db.vehicle, error: null };
        if (table === 'user_devices') return { data: [{ push_token: 'tok' }], error: null };
        return { data: [], error: null };
      };
      const q: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'in', 'like', 'lt', 'not', 'order', 'limit']) q[m] = () => q;
      q.insert = () => { op = 'insert'; return q; };
      q.update = () => { op = 'update'; return q; };
      q.single = async () => answer();
      q.maybeSingle = async () => answer();
      q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(answer()).then(resolve, reject);
      return q;
    },
    functions: { invoke: async () => { db.pushes++; return { error: null }; } },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
};

let handler: (req: Request) => Promise<Response>;

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] }, serve: (h: typeof handler) => { handler = h; } });
  await import('./index.ts');
});

const doc = (document_type: string, verified_at: string | null, uploaded_at = '2026-11-01T00:00:00Z') => ({
  document_type, is_verified: verified_at !== null, uploaded_at, verified_at,
});
const ID_AND_SELFIE = [doc('national_id', '2026-11-02T00:00:00Z'), doc('selfie', '2026-11-02T00:00:00Z')];

async function run() {
  const res = await handler(new Request('https://x/auto-admin', { method: 'POST', headers: { apikey: KEY } }));
  return (await res.json()) as { drivers_approved: number; errors: number };
}

beforeEach(() => {
  db.vehicle = { id: 'v1', type: 'bicicleta', photo_required_since: CHANGE };
  db.docs = [...ID_AND_SELFIE];
  db.approveError = null;
  db.writes = [];
  db.pushes = 0;
  db.legacyClose = undefined;
  db.incidentReads = 0;
});

describe('auto-admin approves a bicycle only with a photo reviewed after the change', () => {
  it('does not approve it without a photo', async () => {
    expect((await run()).drivers_approved).toBe(0);
    expect(db.writes).not.toContain('approve');
  });

  it('does not approve it with the photo of the old moto', async () => {
    db.docs.push(doc('vehicle_photo', '2026-11-02T00:00:00Z'));
    expect((await run()).drivers_approved).toBe(0);
    expect(db.writes).not.toContain('approve');
  });

  it('does not approve it while the new photo is pending', async () => {
    db.docs.push(doc('vehicle_photo', null, '2026-12-02T00:00:00Z'), doc('vehicle_photo', '2026-11-02T00:00:00Z'));
    expect((await run()).drivers_approved).toBe(0);
    expect(db.writes).not.toContain('approve');
  });

  it('approves it with three documents, the photo reviewed after the change', async () => {
    db.docs.push(doc('vehicle_photo', '2026-12-01T10:00:00Z', '2026-11-30T23:59:00Z'));
    expect((await run()).drivers_approved).toBe(1);
    expect(db.writes).toContain('insert admin_actions');
    expect(db.pushes).toBe(1);
  });

  it('records nothing and sends no push when the server refuses the approval', async () => {
    db.docs.push(doc('vehicle_photo', '2026-12-01T10:00:00Z'));
    db.approveError = { message: 'Falta verificar la foto del vehículo actual.' };
    const out = await run();
    expect(out.drivers_approved).toBe(0);
    expect(out.errors).toBe(1);
    expect(db.writes).not.toContain('insert admin_actions');
    expect(db.pushes).toBe(0);
  });

  it('still asks a moto for the license and the registration', async () => {
    db.vehicle = { id: 'v1', type: 'moto' };
    db.docs.push(doc('vehicle_photo', '2026-11-02T00:00:00Z'));
    expect((await run()).drivers_approved).toBe(0);
    db.docs.push(doc('drivers_license', '2026-11-02T00:00:00Z'), doc('vehicle_registration', '2026-11-02T00:00:00Z'));
    expect((await run()).drivers_approved).toBe(1);
  });
});

it.each([undefined, false, true, 'true', 'false'])('D06 leaves resolved incidents untouched, legacy switch %s', async enabled => {
  db.legacyClose = enabled;
  expect(await run()).toMatchObject({ success: true, errors: 0, incidents_closed: 0 });
  expect(db.incidentReads).toBe(0);
  expect(db.writes).not.toContain('update incident_reports');
  expect(db.writes).not.toContain('insert admin_actions');
  expect(db.writes).toContain('update auto_admin_runs');
});
