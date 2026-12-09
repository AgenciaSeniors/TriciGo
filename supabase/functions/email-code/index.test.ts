import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real email-code handler. Replaced: supabase-js (esm.sh) with a fake that records
// every call and answers from `db`, the rate limiter, and fetch (the relay to send-email).
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: vi.fn(
    (retryAfterMs: number) =>
      new Response(JSON.stringify({ error: 'rate_limited', retry_after_ms: retryAfterMs }), { status: 429 }),
  ),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

interface Call {
  table: string;
  op: string;
  args: unknown[];
}

const db = vi.hoisted(() => ({
  calls: [] as Call[],
  user: null as { id: string } | null,
  /** users row found by ilike(email): the owner of an address. */
  emailOwner: null as { id: string } | null,
  /** a second account with the same address (users.email is not unique). */
  emailOwner2: null as { id: string } | null,
  emailLookupError: null as { message: string } | null,
  /** failure of every security_audit_log insert. */
  auditError: null as { message: string } | null,
  /** auth.users owner of an address (lookup_auth_user_by_contact). */
  authOwner: null as string | null,
  /** users.email of the caller when read by id. */
  ownEmail: 'ana@example.com' as string | null,
  rpc: {} as Record<string, unknown>,
  authUpdateError: null as { message: string } | null,
  stampRows: [{ id: 'x' }] as unknown[],
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => {
  function query(table: string) {
    let selected = '';
    let byEmail = false;
    let isUpdate = false;
    let isInsert = false;
    let notId: unknown = undefined;
    const q: Record<string, unknown> = {};
    const step = (op: string) => (...args: unknown[]) => {
      db.calls.push({ table, op, args });
      if (op === 'select') selected = String(args[0] ?? '');
      if (op === 'ilike') byEmail = true;
      if (op === 'update') isUpdate = true;
      if (op === 'insert') isInsert = true;
      if (op === 'neq' && args[0] === 'id') notId = args[1];
      return q;
    };
    for (const op of ['select', 'ilike', 'eq', 'neq', 'limit', 'update', 'insert']) q[op] = step(op);
    const result = () => {
      if (isInsert) return { data: null, error: table === 'security_audit_log' ? db.auditError : null };
      if (table === 'users' && byEmail) {
        const rows = [db.emailOwner, db.emailOwner2].filter((r): r is { id: string } => !!r && r.id !== notId);
        return { data: rows, error: db.emailLookupError };
      }
      if (table === 'users' && isUpdate && selected) return { data: db.stampRows, error: null };
      if (table === 'users' && selected.includes('email')) return { data: { email: db.ownEmail }, error: null };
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
          db.user ? { data: { user: db.user }, error: null } : { data: { user: null }, error: { message: 'invalid JWT' } },
        admin: {
          updateUserById: async (id: string, attrs: unknown) => {
            db.calls.push({ table: 'auth', op: 'updateUserById', args: [id, attrs] });
            return { data: null, error: db.authUpdateError };
          },
        },
      },
      from: (table: string) => query(table),
      rpc: async (fn: string, args: unknown) => {
        db.calls.push({ table: `rpc:${fn}`, op: 'rpc', args: [args] });
        if (fn === 'lookup_auth_user_by_contact') return { data: db.authOwner, error: null };
        return { data: db.rpc[fn] ?? null, error: null };
      },
    }),
  };
});

// Fake key material: same shape as a real secret key, not a credential.
const SERVICE_KEY = 'sb_secret_TESTtestTESTtestTESTtest01';
const USER_ID = '00000000-0000-4000-8000-0000000000aa';
const OLD_ID = '00000000-0000-4000-8000-0000000000bb';
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_test',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: SERVICE_KEY }),
};

const relay = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
let handler: (req: Request) => Promise<Response>;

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
  limiter.rateLimit.mockReset();
  limiter.rateLimit.mockResolvedValue({ allowed: true, remaining: 1, retryAfterMs: 0 });
  relay.mockClear();
  relay.mockImplementation(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
  db.calls = [];
  db.user = { id: USER_ID };
  db.emailOwner = null;
  db.emailOwner2 = null;
  db.emailLookupError = null;
  db.auditError = null;
  db.authOwner = null;
  db.ownEmail = 'ana@example.com';
  db.rpc = {};
  db.authUpdateError = null;
  db.stampRows = [{ id: USER_ID }];
});

function call(body: Record<string, unknown>, auth = true): Request {
  return new Request('https://example.supabase.co/functions/v1/email-code', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': '152.206.10.20',
      ...(auth ? { Authorization: 'Bearer user.jwt.token' } : {}),
    },
    body: JSON.stringify(body),
  });
}

const issued = (email = 'ana@example.com') => ({
  result: 'issued', code: '123456', email, email_masked: 'an…@example.com', expires_in_s: 600,
});
const relayed = () => JSON.parse(String((relay.mock.calls[0] as unknown as [string, RequestInit])[1].body));
const order = () => db.calls.map((c) => `${c.table}:${c.op}`);

describe('email-code', () => {
  it('needs a session', async () => {
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }, false));
    expect(res.status).toBe(401);
    expect(db.calls.filter((c) => c.table.startsWith('rpc:'))).toEqual([]);
  });

  it('refuses the reserved login addresses', async () => {
    const res = await handler(call({ action: 'send_confirm', email: 'phone_5355550101@tricigo.app' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_email' });
  });

  it('refuses an address another account already has', async () => {
    db.emailOwner = { id: OLD_ID };
    const res = await handler(call({ action: 'send_confirm', email: 'Ana@Example.com' }));
    expect(res.status).toBe(409);
    expect(db.calls.some((c) => c.table === 'users' && c.op === 'update')).toBe(false);
  });

  it('issues the code first, then stores the address unconfirmed and mails a code that never comes back', async () => {
    db.rpc.email_code_issue = issued();
    const res = await handler(call({ action: 'send_confirm', email: 'Ana@Example.com' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ success: true, email_masked: 'an…@example.com' });
    expect(JSON.stringify(body)).not.toContain('123456');
    const update = db.calls.find((c) => c.table === 'users' && c.op === 'update');
    expect(update?.args[0]).toEqual({ email: 'ana@example.com', email_verified_at: null });
    expect(order().indexOf('rpc:email_code_issue:rpc')).toBeLessThan(order().indexOf('users:update'));
    expect(db.calls.find((c) => c.table === 'rpc:email_code_issue')?.args[0]).toEqual({
      p_requester: USER_ID, p_purpose: 'confirm_email', p_identity: null, p_email: 'ana@example.com',
    });
    expect(relay).toHaveBeenCalledTimes(1);
    expect(relayed()).toMatchObject({ recipient_email: 'ana@example.com', subject: 'Tu código para confirmar tu correo en TriciGo' });
    expect(relayed().template).toContain('123456');
  });

  it('passes the wait on to the app and sends nothing', async () => {
    db.rpc.email_code_issue = { result: 'cooldown', retry_after_s: 42 };
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'cooldown', retry_after_s: 42 });
    expect(relay).not.toHaveBeenCalled();
    // The stored address did not change: no code went out for the new one.
    expect(db.calls.some((c) => c.table === 'users' && c.op === 'update')).toBe(false);
  });

  it('a wrong code says how many attempts are left and confirms nothing', async () => {
    db.rpc.email_code_check = { result: 'wrong_code', attempts_left: 3 };
    const res = await handler(call({ action: 'verify_confirm', code: '000000' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'wrong_code', attempts_left: 3 });
    expect(db.calls.some((c) => c.op === 'updateUserById')).toBe(false);
  });

  it('the right code confirms: login address first, then the stamp on that same address', async () => {
    db.rpc.email_code_check = { result: 'ok', target_user_id: USER_ID, email: 'ana@example.com' };
    const res = await handler(call({ action: 'verify_confirm', code: '123456' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const authUpdate = db.calls.find((c) => c.op === 'updateUserById');
    expect(authUpdate?.args).toEqual([USER_ID, { email: 'ana@example.com', email_confirm: true }]);
    const stampIdx = db.calls.findIndex((c) => c.table === 'users' && c.op === 'update');
    expect(stampIdx).toBeGreaterThan(db.calls.indexOf(authUpdate!));
    const filters = db.calls.slice(stampIdx).filter((c) => c.op === 'eq').map((c) => c.args);
    expect(filters).toContainEqual(['email', 'ana@example.com']);
  });

  it('a code for an address the account no longer has confirms nothing', async () => {
    db.rpc.email_code_check = { result: 'ok', target_user_id: USER_ID, email: 'ana@example.com' };
    db.ownEmail = 'otra@example.com';
    const res = await handler(call({ action: 'verify_confirm', code: '123456' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'code_expired' });
    expect(db.calls.some((c) => c.op === 'updateUserById')).toBe(false);
  });

  it('a recovery code goes to the old account and only the masked address comes back', async () => {
    db.rpc.email_code_issue = issued('viejo@gmail.com');
    const res = await handler(call({ action: 'send_recovery', identity_number: '85010112345' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, email_masked: 'an…@example.com' });
    expect(db.calls.find((c) => c.table === 'rpc:email_code_issue')?.args[0]).toEqual({
      p_requester: USER_ID, p_purpose: 'recover_account', p_identity: '85010112345', p_email: null,
    });
    expect(relayed()).toMatchObject({ recipient_email: 'viejo@gmail.com' });
  });

  it('no recovery code without a mailable address', async () => {
    db.rpc.email_code_issue = { result: 'no_email' };
    const res = await handler(call({ action: 'send_recovery', identity_number: '85010112345' }));
    expect(res.status).toBe(404);
    expect(relay).not.toHaveBeenCalled();
  });

  it('a mail that send-email rejects is reported, so the app can offer another code', async () => {
    db.rpc.email_code_issue = issued();
    relay.mockImplementation(async () => new Response('{}', { status: 500 }));
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'send_failed' });
  });

  it('counts calls per client IP: 20 an hour', async () => {
    db.rpc.email_code_issue = issued();
    await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(limiter.rateLimit).toHaveBeenCalledWith('email-code-ip:152.206.10.20', 20, 3_600_000);
  });

  it('asking for addresses is counted per account too: 10 an hour', async () => {
    db.rpc.email_code_issue = issued();
    limiter.rateLimit.mockImplementation(async (key: string) =>
      key.startsWith('email-code-user:')
        ? { allowed: false, remaining: 0, retryAfterMs: 1000 }
        : { allowed: true, remaining: 1, retryAfterMs: 0 });
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(429);
    expect(limiter.rateLimit).toHaveBeenCalledWith(`email-code-user:${USER_ID}`, 10, 3_600_000);
    expect(db.calls.some((c) => c.table === 'users' && c.op === 'ilike')).toBe(false);
  });

  it('an address on two other accounts is still taken', async () => {
    db.emailOwner = { id: USER_ID };
    db.emailOwner2 = { id: OLD_ID };
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'email_already_taken' });
  });

  it('the caller\'s own address is not taken', async () => {
    db.emailOwner = { id: USER_ID };
    db.rpc.email_code_issue = issued();
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(200);
  });

  it('an address that another account holds only in auth.users is taken', async () => {
    db.authOwner = OLD_ID;
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'email_already_taken' });
    expect(db.calls.some((c) => c.table === 'rpc:email_code_issue')).toBe(false);
  });

  it('a failed address lookup refuses instead of letting the address through', async () => {
    db.emailLookupError = { message: 'timeout' };
    db.rpc.email_code_issue = issued();
    const res = await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(res.status).toBe(500);
    expect(db.calls.some((c) => c.table === 'rpc:email_code_issue')).toBe(false);
  });

  it('a refused code writes no audit row', async () => {
    db.rpc.email_code_issue = { result: 'cooldown', retry_after_s: 10 };
    await handler(call({ action: 'send_confirm', email: 'ana@example.com' }));
    expect(db.calls.some((c) => c.table === 'security_audit_log')).toBe(false);
  });

  it('a failed audit row is logged', async () => {
    db.rpc.email_code_check = { result: 'ok', target_user_id: USER_ID, email: 'ana@example.com' };
    db.auditError = { message: 'insert failed' };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await handler(call({ action: 'verify_confirm', code: '123456' }));
    expect(res.status).toBe(200);
    expect(spy.mock.calls.some((c) => String(c[0]).includes('audit row for the confirmation'))).toBe(true);
    spy.mockRestore();
  });
});
