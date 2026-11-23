import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real move-driver-phone handler. Replaced: supabase-js (esm.sh) with a fake that keeps
// a tiny in-memory world and records every call, the rate limiter, and Deno.
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(async () => ({ allowed: true, remaining: 1, retryAfterMs: 0 })),
  rateLimitResponse: vi.fn(() => new Response('{"error":"rate_limited"}', { status: 429 })),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

interface Account {
  role: string;
  is_active: boolean;
  phone: string | null;
  phone_confirmed_at: string | null;
  email: string;
  banned_until: string | null;
  profile: { id: string; status: string } | null;
  balance: number;
  rides: number;
}

const w = vi.hoisted(() => ({
  calls: [] as string[],
  caller: null as string | null,
  accounts: {} as Record<string, Account>,
  rpc: {} as Record<string, unknown>,
  updateError: null as { message: string } | null,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    const f: Record<string, unknown> = {};
    let patch: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {};
    q.select = () => q;
    q.eq = (c: string, v: unknown) => { f[c] = v; return q; };
    q.neq = () => q;
    q.update = (p: Record<string, unknown>) => { patch = p; return q; };
    q.insert = (row: Record<string, unknown>) => { w.inserts.push({ table, row }); return q; };
    const acc = () => w.accounts[String(f.id ?? f.user_id ?? f.customer_id ?? '')];
    const result = () => {
      if (patch) {
        w.calls.push(`update:${table}:${String(f.id)}:${JSON.stringify(patch)}`);
        return { data: null, error: null };
      }
      if (table === 'users') { const a = acc(); return { data: a ? { id: f.id, role: a.role, is_active: a.is_active } : null, error: null }; }
      if (table === 'driver_profiles') return { data: acc()?.profile ?? null, error: null };
      if (table === 'wallet_accounts') return { data: acc() ? [{ balance: acc()!.balance, held_balance: 0 }] : [], error: null };
      if (table === 'rides') {
        if ('customer_id' in f) return { count: acc()?.rides ?? 0, error: null };
        const owner = Object.values(w.accounts).find((a) => a.profile?.id === f.driver_id);
        return { count: owner ? 0 : 0, error: null };
      }
      return { data: null, error: null };
    };
    q.maybeSingle = async () => result();
    q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve(result()).then(ok, ko);
    return q;
  }
  return {
    createClient: () => ({
      auth: {
        getUser: async () =>
          w.caller ? { data: { user: { id: w.caller } }, error: null } : { data: { user: null }, error: { message: 'bad jwt' } },
        admin: {
          getUserById: async (id: string) => {
            const a = w.accounts[id];
            return a
              ? { data: { user: { id, phone: a.phone, phone_confirmed_at: a.phone_confirmed_at, email: a.email, banned_until: a.banned_until } }, error: null }
              : { data: { user: null }, error: { message: 'not found' } };
          },
          updateUserById: async (id: string, attrs: Record<string, unknown>) => {
            w.calls.push(`updateUserById:${id}:${JSON.stringify(attrs)}`);
            if (w.updateError) return { data: null, error: w.updateError };
            if (attrs.phone && w.accounts[id]) w.accounts[id].phone = String(attrs.phone);
            return { data: null, error: null };
          },
          deleteUser: async (id: string) => {
            w.calls.push(`deleteUser:${id}`);
            delete w.accounts[id];
            return { error: null };
          },
          generateLink: async (args: { email: string }) => {
            w.calls.push(`generateLink:${args.email}`);
            return { data: { properties: { hashed_token: 'hash-for-' + args.email } }, error: null };
          },
        },
      },
      from: (table: string) => query(table),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        w.calls.push(`rpc:${fn}`);
        if (fn === 'prepare_account_deletion') return { data: {}, error: null };
        if (fn === 'lookup_auth_user_by_contact') {
          const digits = String(args.p_phone ?? '').replace(/\D/g, '');
          const hit = Object.entries(w.accounts).find(([, a]) => (a.phone ?? '').replace(/\D/g, '') === digits);
          return { data: hit ? hit[0] : null, error: null };
        }
        return { data: w.rpc[fn] ?? null, error: null };
      },
      storage: { from: () => ({ list: async () => ({ data: [], error: null }), remove: async () => ({ data: [], error: null }) }) },
    }),
  };
});

const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
};
const OLD = 'a0000000-0000-4000-8000-000000000001';
const NEW = 'a0000000-0000-4000-8000-000000000002';
const OPS = 'a0000000-0000-4000-8000-000000000003';
const MKT = 'a0000000-0000-4000-8000-000000000004';

let handler: (req: Request) => Promise<Response>;
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (n: string) => env[n] }, serve: (h: typeof handler) => { handler = h; } });
  await import('./index.ts');
});

const base = (over: Partial<Account>): Account => ({
  role: 'customer', is_active: true, phone: null, phone_confirmed_at: null, email: 'x@tricigo.app',
  banned_until: null, profile: null, balance: 0, rides: 0, ...over,
});

beforeEach(() => {
  w.calls = [];
  w.inserts = [];
  w.rpc = {};
  w.updateError = null;
  w.caller = NEW;
  w.accounts = {
    [OLD]: base({ role: 'driver', phone: '5355550171', phone_confirmed_at: '2026-07-01', email: 'viejo@gmail.com', profile: { id: 'p-old', status: 'approved' } }),
    [NEW]: base({ phone: '5355550134', phone_confirmed_at: '2026-11-22', email: 'phone_5355550134@tricigo.app', profile: { id: 'p-new', status: 'pending_verification' } }),
    [OPS]: base({ role: 'operator', email: 'ops@tricigo.com' }),
    [MKT]: base({ role: 'marketing', email: 'mkt@tricigo.com' }),
  };
});

const post = (body: Record<string, unknown>) =>
  handler(new Request('https://example.supabase.co/functions/v1/move-driver-phone', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user.jwt' },
    body: JSON.stringify(body),
  }));

const ok = { result: 'ok', target_user_id: OLD, email: 'viejo@gmail.com' };

describe('move-driver-phone — recover', () => {
  it('a wrong code changes nothing', async () => {
    w.rpc.email_code_check = { result: 'wrong_code', attempts_left: 2 };
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '000000' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'wrong_code', attempts_left: 2 });
    expect(w.calls.filter((c) => c.startsWith('deleteUser') || c.startsWith('updateUserById'))).toEqual([]);
  });

  it('refuses when the new account is not empty, and touches neither account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[NEW].rides = 1;
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '123456' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'target_not_empty', blockers: ['has_rides'] });
    expect(w.calls.filter((c) => c.startsWith('deleteUser') || c.startsWith('updateUserById'))).toEqual([]);
  });

  it('moves the number: the empty account goes first, then the old one gets the number, then a sign-in', async () => {
    w.rpc.email_code_check = ok;
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '123456' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, token_hash: 'hash-for-viejo@gmail.com', phone_moved: true });
    const del = w.calls.indexOf(`deleteUser:${NEW}`);
    const upd = w.calls.findIndex((c) => c.startsWith(`updateUserById:${OLD}`));
    expect(del).toBeGreaterThanOrEqual(0);
    expect(upd).toBeGreaterThan(del);
    expect(w.calls[upd]).toBe(`updateUserById:${OLD}:{"phone":"+5355550134","phone_confirm":true}`);
    expect(w.calls).toContain(`update:users:${OLD}:{"phone":"+5355550134"}`);
  });

  it('a Google account has no number to move: it only signs in to the old account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[NEW].phone = null;
    w.accounts[NEW].phone_confirmed_at = null;
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '123456' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, token_hash: 'hash-for-viejo@gmail.com', phone_moved: false });
    expect(w.calls.some((c) => c.startsWith('updateUserById'))).toBe(false);
    expect(w.calls).toContain(`deleteUser:${NEW}`);
  });

  it('never recovers into a staff account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[OLD].role = 'admin';
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '123456' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'old_account_unavailable' });
    expect(w.calls.some((c) => c.startsWith('deleteUser'))).toBe(false);
  });

  it('when the number cannot be set, says so: the number is free and the move can be repeated', async () => {
    w.rpc.email_code_check = ok;
    w.updateError = { message: 'boom' };
    const res = await post({ mode: 'recover', identity_number: '85010112345', code: '123456' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'phone_move_failed' });
  });
});

describe('move-driver-phone — staff', () => {
  it('marketing cannot move numbers', async () => {
    w.caller = MKT;
    const res = await post({ mode: 'staff', driver_user_id: OLD, new_phone: '55550199', reason: 'cambió de número' });
    expect(res.status).toBe(403);
  });

  it('nobody moves their own account', async () => {
    w.caller = OPS;
    w.accounts[OPS].profile = { id: 'p-ops', status: 'approved' };
    const res = await post({ mode: 'staff', driver_user_id: OPS, new_phone: '55550199', reason: 'cambió de número' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'self' });
  });

  it('a free number goes straight to the driver, with a row in admin_actions', async () => {
    w.caller = OPS;
    const res = await post({ mode: 'staff', driver_user_id: OLD, new_phone: '55550199', reason: 'cambió de número' });
    expect(res.status).toBe(200);
    expect(w.calls).toContain(`updateUserById:${OLD}:{"phone":"+5355550199","phone_confirm":true}`);
    expect(w.calls.some((c) => c.startsWith('deleteUser'))).toBe(false);
    const audit = w.inserts.find((i) => i.table === 'admin_actions');
    expect(audit?.row).toMatchObject({
      admin_id: OPS, action: 'move_driver_phone', target_type: 'user', target_id: OLD,
      old_values: { phone: '5355550171' }, new_values: { phone: '+5355550199', deleted_holder: null }, reason: 'cambió de número',
    });
  });

  it('a number held by an account with money is refused, and nothing is deleted', async () => {
    w.caller = OPS;
    w.accounts[NEW].balance = 500;
    const res = await post({ mode: 'staff', driver_user_id: OLD, new_phone: '+53 5555 0134', reason: 'cambió de número' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'target_not_empty', blockers: ['has_balance'] });
    expect(w.calls.some((c) => c.startsWith('deleteUser'))).toBe(false);
  });

  it('an empty account holding the number is deleted first', async () => {
    w.caller = OPS;
    const res = await post({ mode: 'staff', driver_user_id: OLD, new_phone: '5355550134', reason: 'cambió de número' });
    expect(res.status).toBe(200);
    expect(w.calls.indexOf(`deleteUser:${NEW}`)).toBeLessThan(w.calls.findIndex((c) => c.startsWith(`updateUserById:${OLD}`)));
  });

  it('rejects a number that is not a Cuban mobile, and a short reason', async () => {
    w.caller = OPS;
    expect((await post({ mode: 'staff', driver_user_id: OLD, new_phone: '12345', reason: 'cambió de número' })).status).toBe(400);
    expect((await post({ mode: 'staff', driver_user_id: OLD, new_phone: '55550199', reason: 'no' })).status).toBe(400);
  });

  it('the driver already has that number', async () => {
    w.caller = OPS;
    const res = await post({ mode: 'staff', driver_user_id: OLD, new_phone: '55550171', reason: 'cambió de número' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_has_number' });
  });
});
