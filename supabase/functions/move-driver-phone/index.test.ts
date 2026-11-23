import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real move-driver-phone handler. Replaced: supabase-js (esm.sh) with a fake that keeps
// a tiny in-memory world and records every call, the rate limiter, fetch and Deno.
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
  ledger: number;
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
    q.in = (c: string, v: unknown) => { f[c] = v; return q; };
    q.update = (p: Record<string, unknown>) => { patch = p; return q; };
    q.insert = (row: Record<string, unknown>) => { w.inserts.push({ table, row }); return q; };
    const acc = () => w.accounts[String(f.id ?? f.user_id ?? f.customer_id ?? '')];
    const result = () => {
      if (patch) {
        w.calls.push(`update:${table}:${String(f.id)}:${JSON.stringify(patch)}`);
        return { data: null, error: null };
      }
      if (table === 'users') {
        const a = acc();
        return { data: a ? { id: f.id, role: a.role, is_active: a.is_active, full_name: 'Nombre', created_at: '2026-11-22' } : null, error: null };
      }
      if (table === 'driver_profiles') return { data: acc()?.profile ?? null, error: null };
      if (table === 'wallet_accounts') return { data: acc() ? [{ id: `w-${String(f.user_id)}`, balance: acc()!.balance, held_balance: 0 }] : [], error: null };
      if (table === 'ledger_entries') {
        const ids = (f.account_id as string[]) ?? [];
        const owner = ids[0]?.replace(/^w-/, '') ?? '';
        return { count: w.accounts[owner]?.ledger ?? 0, error: null };
      }
      if (table === 'rides') return { count: 'customer_id' in f ? acc()?.rides ?? 0 : 0, error: null };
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
              : { data: { user: null }, error: { message: 'User not found' } };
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
        w.calls.push(`rpc:${fn}${fn === '_revoke_user_sessions' ? `:${String(args.p_user)}` : ''}`);
        if (fn === 'prepare_account_deletion') return { data: {}, error: null };
        if (fn === '_revoke_user_sessions') return { data: 2, error: null };
        if (fn === 'mailable_user_emails') return { data: [], error: null };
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
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200 })));
  await import('./index.ts');
});

const base = (over: Partial<Account>): Account => ({
  role: 'customer', is_active: true, phone: null, phone_confirmed_at: null, email: 'x@tricigo.app',
  banned_until: null, profile: null, balance: 0, rides: 0, ledger: 0, ...over,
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
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user.jwt', 'x-forwarded-for': '152.206.10.20' },
    body: JSON.stringify(body),
  }));

const ok = { result: 'ok', target_user_id: OLD, email: 'viejo@gmail.com' };
const changed = () => w.calls.filter((c) => /^(deleteUser|updateUserById|rpc:_revoke)/.test(c));

describe('move-driver-phone — recover', () => {
  it('counts calls per client IP', async () => {
    w.rpc.email_code_check = ok;
    await post({ mode: 'recover', code: '123456' });
    expect(limiter.rateLimit).toHaveBeenCalledWith('move-driver-phone-ip:152.206.10.20', 20, 3_600_000);
  });

  it('a wrong code changes nothing', async () => {
    w.rpc.email_code_check = { result: 'wrong_code', attempts_left: 2 };
    const res = await post({ mode: 'recover', code: '000000' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'wrong_code', attempts_left: 2 });
    expect(changed()).toEqual([]);
  });

  it('refuses when the new account is not empty, and touches neither account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[NEW].rides = 1;
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'target_not_empty', blockers: ['has_rides'] });
    expect(changed()).toEqual([]);
  });

  it('a new account whose wallet moved money is not empty', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[NEW].ledger = 3;
    const res = await post({ mode: 'recover', code: '123456' });
    expect(await res.json()).toMatchObject({ error: 'target_not_empty', blockers: ['has_history'] });
    expect(changed()).toEqual([]);
  });

  it('signs the old account out, deletes the empty one, then moves the number and hands back a sign-in', async () => {
    w.rpc.email_code_check = ok;
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, token_hash: 'hash-for-viejo@gmail.com', phone_moved: true });
    expect(changed()).toEqual([
      `rpc:_revoke_user_sessions:${OLD}`,
      `deleteUser:${NEW}`,
      `updateUserById:${OLD}:{"phone":"+5355550134","phone_confirm":true}`,
    ]);
    expect(w.calls).toContain(`update:users:${OLD}:{"phone":"+5355550134"}`);
  });

  it('a Google account has no number to move: it only signs in to the old account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[NEW].phone = null;
    w.accounts[NEW].phone_confirmed_at = null;
    const res = await post({ mode: 'recover', code: '123456' });
    expect(await res.json()).toEqual({ success: true, token_hash: 'hash-for-viejo@gmail.com', phone_moved: false });
    expect(w.calls.some((c) => c.startsWith('updateUserById'))).toBe(false);
    expect(w.calls).toContain(`deleteUser:${NEW}`);
  });

  it('with no number to move and no sign-in link it deletes nothing', async () => {
    w.rpc.email_code_check = { ...ok, email: 'viejo@gmail.com' };
    w.accounts[NEW].phone = null;
    w.accounts[NEW].phone_confirmed_at = null;
    w.accounts[OLD].email = 'phone_5355550171@tricigo.app';
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'no_way_back' });
    expect(changed()).toEqual([]);
  });

  it('no sign-in link to a login address the code did not go to', async () => {
    w.rpc.email_code_check = { ...ok, email: 'otro@gmail.com' };
    const res = await post({ mode: 'recover', code: '123456' });
    expect(await res.json()).toEqual({ success: true, token_hash: null, phone_moved: true });
    expect(w.calls.some((c) => c.startsWith('generateLink'))).toBe(false);
  });

  it('never recovers into a staff account', async () => {
    w.rpc.email_code_check = ok;
    w.accounts[OLD].role = 'admin';
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'old_account_unavailable' });
    expect(changed()).toEqual([]);
  });

  it('when the number cannot be set, the sign-in link still gets the person in', async () => {
    w.rpc.email_code_check = ok;
    w.updateError = { message: 'boom' };
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, token_hash: 'hash-for-viejo@gmail.com', phone_moved: false });
  });

  it('when the number cannot be set and there is no link, it says so: the number is free to retry', async () => {
    w.rpc.email_code_check = { ...ok, email: 'otro@gmail.com' };
    w.updateError = { message: 'boom' };
    const res = await post({ mode: 'recover', code: '123456' });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'phone_move_failed' });
  });
});

describe('move-driver-phone — staff', () => {
  const staff = (over: Record<string, unknown> = {}) =>
    post({ mode: 'staff', driver_user_id: OLD, new_phone: '55550134', reason: 'cambió de número', expected_holder: NEW, ...over });

  beforeEach(() => { w.caller = OPS; });

  it('marketing cannot move numbers, nor a blocked operator', async () => {
    w.caller = MKT;
    expect((await staff()).status).toBe(403);
    w.caller = OPS;
    w.accounts[OPS].is_active = false;
    expect((await staff()).status).toBe(403);
  });

  it('nobody moves their own account', async () => {
    w.accounts[OPS].profile = { id: 'p-ops', status: 'approved' };
    const res = await staff({ driver_user_id: OPS });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'self' });
  });

  it('a number nobody signed in with is refused: support never hands an account to an unproven number', async () => {
    const res = await staff({ new_phone: '55550199' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'number_not_verified' });
    expect(changed()).toEqual([]);
  });

  it('the preview shows the account that holds the number and changes nothing', async () => {
    const res = await post({ mode: 'staff_preview', driver_user_id: OLD, new_phone: '55550134' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      holder: { user_id: NEW, full_name: 'Nombre', created_at: '2026-11-22', blockers: [] },
    });
    expect(changed()).toEqual([]);
  });

  it('deletes only the account that was previewed', async () => {
    const res = await staff({ expected_holder: 'a0000000-0000-4000-8000-0000000000ff' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'holder_changed' });
    expect(changed()).toEqual([]);
  });

  it('an empty holder is deleted first; the driver is signed out and gets the number; admin_actions records it', async () => {
    const res = await staff();
    expect(res.status).toBe(200);
    expect(changed()).toEqual([
      `deleteUser:${NEW}`,
      `rpc:_revoke_user_sessions:${OLD}`,
      `updateUserById:${OLD}:{"phone":"+5355550134","phone_confirm":true}`,
    ]);
    const audit = w.inserts.find((i) => i.table === 'admin_actions');
    expect(audit?.row).toMatchObject({
      admin_id: OPS, action: 'move_driver_phone', target_type: 'user', target_id: OLD,
      old_values: { phone: '5355550171' }, new_values: { phone: '+5355550134', deleted_holder: NEW }, reason: 'cambió de número',
    });
  });

  it('a holder with money is refused, and nothing is deleted', async () => {
    w.accounts[NEW].balance = 500;
    const res = await staff({ new_phone: '+53 5555 0134' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'target_not_empty', blockers: ['has_balance'] });
    expect(changed()).toEqual([]);
  });

  it('rejects a number that is not a Cuban mobile, and a short reason', async () => {
    expect((await staff({ new_phone: '12345' })).status).toBe(400);
    expect((await staff({ reason: 'no' })).status).toBe(400);
  });

  it('the driver already has that number', async () => {
    const res = await staff({ new_phone: '55550171' });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'already_has_number' });
  });
});
