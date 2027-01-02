import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real send-bulk-sms handler. Replaced: supabase-js (esm.sh) with a fake client that
// answers the users read and the sms_routes read and records which tables were read, and the D7
// sender, whose calls these tests look at.
const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('../_shared/d7.ts', () => d7);

const db = vi.hoisted(() => ({
  reads: [] as string[],
  users: [] as Array<{ id: string; phone: string | null }>,
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null }, error: { message: 'invalid' } }) },
    from: (table: string) => {
      db.reads.push(table);
      const q: Record<string, unknown> = {};
      Object.assign(q, {
        select: () => q,
        in: () => q,
        not: () => q,
        eq: () => q,
        abortSignal: () => q,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) =>
          Promise.resolve({ data: table === 'users' ? db.users : [], error: null }).then(ok, bad),
      });
      return q;
    },
  }),
}));

const KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: KEY }),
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
  d7.sendSmsViaD7.mockReset();
  d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
  db.reads = [];
  db.users = [
    { id: 'u1', phone: '+5355512345' },
    { id: 'u2', phone: '+5355512346' },
    { id: 'u3', phone: '5355512347' },
  ];
});

const send = (headers: Record<string, string> = { apikey: KEY }) =>
  handler(
    new Request('https://example.supabase.co/functions/v1/send-bulk-sms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ user_ids: ['u1', 'u2', 'u3'], body: 'TriciGo: hola' }),
    }),
  );

describe('send-bulk-sms', () => {
  it('reads the route table once and texts each number with a + through D7, tracked as bulk_campaign', async () => {
    const res = await send();
    expect(await res.json()).toEqual({ ok: true, sent: 2, failed: 0, total_targets: 2 });
    // One load of the routes: the sms_routes row and the two balance rows, read together.
    expect(db.reads.filter((t) => t === 'platform_config')).toHaveLength(3);
    expect(d7.sendSmsViaD7.mock.calls).toEqual([
      ['+5355512345', 'TriciGo: hola', { tracker: expect.anything(), eventType: 'bulk_campaign', signal: expect.any(AbortSignal), onAccepted: expect.any(Function) }],
      ['+5355512346', 'TriciGo: hola', { tracker: expect.anything(), eventType: 'bulk_campaign', signal: expect.any(AbortSignal), onAccepted: expect.any(Function) }],
    ]);
  });

  it('counts a send no provider accepted as failed', async () => {
    d7.sendSmsViaD7.mockResolvedValueOnce({ ok: false, status: 400, error: 'rejected' });
    const res = await send();
    expect(await res.json()).toEqual({ ok: true, sent: 1, failed: 1, total_targets: 2 });
  });

  it('refuses a caller with neither the service key nor a session, and sends nothing', async () => {
    const res = await send({ apikey: 'not-the-key' });
    expect(res.status).toBe(401);
    expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
  });
});
