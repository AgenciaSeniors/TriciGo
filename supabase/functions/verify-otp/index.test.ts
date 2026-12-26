import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Runs the real verify-otp handler. Replaced: supabase-js (esm.sh) with a fake whose
// verify_cuba_otp answer each test sets, and the DB-backed rate limiter (the test
// decides which buckets are full and sees every refund). After a right code the
// handler goes on to find the account: with db.lookupId unset the fake answers that
// lookup with an error, so the budget tests end in a 503. With it set, the fake holds
// an existing account with that phone confirmed and both sign-in paths answer a
// session for it, so a test can see how the session was minted.
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  refundRateLimit: vi.fn(async () => {}),
  rateLimitResponse: vi.fn(
    (retryAfterMs: number) =>
      new Response(JSON.stringify({ error: 'Too many requests. Try again later.' }), {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil(retryAfterMs / 1000)) },
      }),
  ),
}));
vi.mock('../_shared/rate-limiter.ts', () => limiter);

const db = vi.hoisted(() => ({
  verify: { data: null as unknown, error: null as unknown },
  recentlyVerified: false,
  rpcs: [] as string[],
  // Id the account lookup answers; null keeps the lookup failing (503).
  lookupId: null as string | null,
  // No account has the number; createUser answers this id for the new one.
  newId: null as string | null,
  // What public.users answers for password_set_at, or a rejected read.
  mark: { data: null as unknown, error: null as unknown },
  markThrows: false,
  // Arguments the handler passed to select() and eq() on public.users.
  usersSelect: [] as unknown[][],
  usersEq: [] as unknown[][],
}));

interface AccountLookup {
  data: { user: Record<string, unknown> | null };
  error: { message: string } | null;
}

const auth = vi.hoisted(() => {
  const session = (id: string | null) => ({
    access_token: 'access',
    refresh_token: 'refresh',
    expires_in: 3600,
    user: { id },
  });
  return {
    getUserById: vi.fn(
      async (id: string): Promise<AccountLookup> => ({
        data: {
          user: {
            id,
            email: 'carl@gmail.com',
            phone: '5355512345', // GoTrue keeps E.164 digits without the +
            phone_confirmed_at: '2026-09-01T00:00:00Z',
            banned_until: null,
          },
        },
        error: null,
      }),
    ),
    createUser: vi.fn(async (_attrs: Record<string, unknown>) => ({ data: { user: { id: db.newId } }, error: null })),
    signInWithPassword: vi.fn(async () => ({ data: { session: session(db.lookupId ?? db.newId) }, error: null })),
    updateUserById: vi.fn(async () => ({ data: {}, error: null })),
    generateLink: vi.fn(async () => ({ data: { properties: { hashed_token: 'h' } }, error: null })),
    verifyOtp: vi.fn(async () => ({ data: { session: session(db.lookupId ?? db.newId) }, error: null })),
  };
});

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: async (fn: string) => {
      db.rpcs.push(fn);
      if (fn === 'verify_cuba_otp') return db.verify;
      if (fn === 'lookup_auth_user_by_contact' && (db.lookupId || db.newId)) return { data: db.lookupId, error: null };
      return { data: null, error: { message: 'lookup down' } };
    },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      if (table === 'users') {
        q.select = (...args: unknown[]) => {
          db.usersSelect.push(args);
          return q;
        };
        q.eq = (...args: unknown[]) => {
          db.usersEq.push(args);
          return q;
        };
        q.maybeSingle = async () => {
          if (db.markThrows) throw new Error('network down');
          return db.mark;
        };
        return q;
      }
      for (const op of ['select', 'eq', 'gte']) q[op] = () => q;
      q.limit = async () => ({ data: db.recentlyVerified ? [{ id: 'x' }] : [], error: null });
      return q;
    },
    auth: {
      signInWithPassword: auth.signInWithPassword,
      verifyOtp: auth.verifyOtp,
      admin: {
        createUser: auth.createUser,
        getUserById: auth.getUserById,
        updateUserById: auth.updateUserById,
        generateLink: auth.generateLink,
      },
    },
  }),
}));

const USER_ID = '11111111-2222-4333-8444-555555555555';

const PHONE = '+5355512345';
const FAIL_KEY = `otp-fail-day:${PHONE}`;
const DAY = 24 * 60 * 60 * 1000;
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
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
  limiter.rateLimit.mockReset();
  limiter.refundRateLimit.mockClear();
  failSource = 'db';
  db.verify = { data: { ok: false, error: 'invalid_code', attempts_remaining: 3 }, error: null };
  db.recentlyVerified = false;
  db.rpcs = [];
  db.lookupId = null;
  db.newId = null;
  db.mark = { data: { password_set_at: null }, error: null };
  db.markThrows = false;
  db.usersSelect = [];
  db.usersEq = [];
  // mockReset also drops any leftover mockImplementationOnce and goes back to the
  // implementation given to vi.fn.
  for (const fn of Object.values(auth)) fn.mockReset();
});

// Where the fake limiter says it counted the day token (the real one answers 'memory'
// when check_rate_limit fails); every other bucket is counted in the database.
let failSource: 'db' | 'memory' = 'db';
function buckets(...full: string[]) {
  limiter.rateLimit.mockImplementation(async (key: string) => {
    const allowed = !full.some((prefix) => key.startsWith(prefix));
    const source = key.startsWith('otp-fail-day:') ? failSource : 'db';
    return { allowed, remaining: allowed ? 1 : 0, retryAfterMs: allowed ? 0 : 3_600_000, source };
  });
}
const failRefunds = () => limiter.refundRateLimit.mock.calls.filter((c: unknown[]) => c[0] === FAIL_KEY);

const verify = (phone = PHONE, code = '123456') =>
  handler(
    new Request('https://example.supabase.co/functions/v1/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '152.206.10.20' },
      body: JSON.stringify({ phone, code }),
    }),
  );

// The account deletion page says it (account_delete.what_deletes_1): the number is
// free after a deletion, and signing up with it again starts a new account.
describe('verify-otp with a number that has no account', () => {
  it('creates a new account for it and signs in to that one', async () => {
    buckets();
    db.verify = { data: { ok: true }, error: null };
    db.newId = '99999999-8888-4777-8666-555555555555';
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.createUser).toHaveBeenCalledTimes(1);
    expect(auth.createUser.mock.calls[0]![0]).toMatchObject({ phone: PHONE, phone_confirm: true });
    expect(await res.json()).toMatchObject({ session: { user: { id: db.newId } } });
  });
});

describe('verify-otp daily budget of failed codes per number', () => {
  it('takes a token from the shared budget of 20 before checking the code', async () => {
    buckets();
    await verify();
    expect(limiter.rateLimit).toHaveBeenCalledWith(FAIL_KEY, 20, DAY);
  });

  it('keeps the token when the code is wrong', async () => {
    buckets();
    const res = await verify();
    expect(res.status).toBe(400);
    expect(failRefunds()).toEqual([]);
  });

  it('keeps it for an expired code too: a guess against a code verified in the last 3 minutes', async () => {
    buckets();
    db.verify = { data: { ok: false, error: 'no_active_code' }, error: null };
    const res = await verify();
    expect(res.status).toBe(400);
    expect(failRefunds()).toEqual([]);
  });

  it('gives the token back when the code is right', async () => {
    buckets();
    db.verify = { data: { ok: true }, error: null };
    await verify();
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(FAIL_KEY, DAY, 'db');
  });

  // The last two: an older code of the number is still active, and the check compared with that one (TG-499).
  it.each(['no_active_code', 'invalid_code', 'too_many_attempts'])('gives it back on the 3-minute re-mint of a code that was already right (%s)', async (reason) => {
    buckets();
    db.verify = { data: { ok: false, error: reason }, error: null };
    db.recentlyVerified = true;
    await verify();
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(FAIL_KEY, DAY, 'db');
  });

  it('gives it back when the check itself fails (nothing was guessed)', async () => {
    buckets();
    db.verify = { data: null, error: { message: 'db down' } };
    const res = await verify();
    expect(res.status).toBe(503);
    expect(limiter.refundRateLimit).toHaveBeenCalledWith(FAIL_KEY, DAY, 'db');
  });

  it('does not check any code once the number spent its budget', async () => {
    buckets('otp-fail-day:');
    db.verify = { data: { ok: true }, error: null };
    const res = await verify();
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ reason: 'too_many_attempts' });
    expect(res.headers.get('Retry-After')).toBe('3600');
    expect(db.rpcs).not.toContain('verify_cuba_otp');
  });

  it('keys the budget on the phone exactly as the code lookup sees it', async () => {
    buckets();
    await verify('5355512345');
    expect(limiter.rateLimit).toHaveBeenCalledWith(FAIL_KEY, 20, DAY);
  });
});

describe('verify-otp keeps a password the person chose', () => {
  beforeEach(() => {
    buckets();
    db.verify = { data: { ok: true }, error: null };
    db.lookupId = USER_ID;
  });

  it('reads password_set_at of the account the phone resolved to', async () => {
    await verify();
    expect(db.usersSelect).toEqual([['password_set_at']]);
    expect(db.usersEq).toEqual([['id', USER_ID]]);
  });

  it('with password_set_at, the session comes from the magic link and no password is tried or written', async () => {
    db.mark = { data: { password_set_at: '2026-10-16T00:00:00Z' }, error: null };
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.updateUserById).not.toHaveBeenCalledWith(USER_ID, expect.objectContaining({ password: expect.anything() }));
    expect(auth.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'carl@gmail.com' });
  });

  it('when the mark cannot be read, it also uses the magic link', async () => {
    db.mark = { data: null, error: { message: 'column does not exist' } };
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.generateLink).toHaveBeenCalled();
  });

  it('when the mark read throws, it uses the magic link only', async () => {
    db.markThrows = true;
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
    expect(auth.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'carl@gmail.com' });
  });

  it('without the mark, it signs in with the derived password as before and writes nothing', async () => {
    db.mark = { data: { password_set_at: null }, error: null };
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.updateUserById).not.toHaveBeenCalled();
    expect(auth.generateLink).not.toHaveBeenCalled();
  });

  it('with no users row, it also signs in with the derived password as before', async () => {
    db.mark = { data: null, error: null };
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(auth.generateLink).not.toHaveBeenCalled();
  });

  it('mints with the address of the first account lookup when the second lookup fails', async () => {
    db.mark = { data: { password_set_at: '2026-10-16T00:00:00Z' }, error: null };
    const firstLookup = auth.getUserById.getMockImplementation()!;
    auth.getUserById
      .mockImplementationOnce(firstLookup)
      .mockImplementationOnce(async () => ({ data: { user: null }, error: { message: 'auth down' } }));
    const res = await verify();
    expect(res.status).toBe(200);
    expect(auth.getUserById).toHaveBeenCalledTimes(2);
    expect(auth.generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'carl@gmail.com' });
  });
});

describe('verify-otp gives the day token back where the limiter counted it', () => {
  // When check_rate_limit fails, the limiter counts the token in the isolate's memory.
  // Given back through refund_rate_limit, it freed nothing and stayed counted as a
  // failed check (cross-review sms-send-brake-v2, same class as R1).
  it('gives it back to memory after a right code, when that is where it was counted', async () => {
    buckets();
    failSource = 'memory';
    db.verify = { data: { ok: true }, error: null };
    await verify();
    expect(failRefunds()).toEqual([[FAIL_KEY, DAY, 'memory']]);
  });

  it('and when the check itself fails', async () => {
    buckets();
    failSource = 'memory';
    db.verify = { data: null, error: { message: 'db down' } };
    expect((await verify()).status).toBe(503);
    expect(failRefunds()).toEqual([[FAIL_KEY, DAY, 'memory']]);
  });
});
