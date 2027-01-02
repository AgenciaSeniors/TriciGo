import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The limiter with a configured service client. When check_rate_limit fails, the call
// is counted in this isolate's memory, so its give-back has to land in memory too:
// sent to refund_rate_limit, it frees nothing (the database never counted it) and the
// memory token stays taken for the whole window. rateLimit says where it counted the
// call (`source`), and refundRateLimit gives the token back there.

const rpc = vi.hoisted(() => ({
  checkFails: true,
  calls: [] as { name: string; args: Record<string, unknown> }[],
  dbCounts: new Map<string, number>(),
}));

vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({
  createClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpc.calls.push({ name, args });
      const key = String(args.p_key);
      if (name === 'check_rate_limit') {
        if (rpc.checkFails) return { data: null, error: { message: 'canceling statement due to statement timeout' } };
        const count = (rpc.dbCounts.get(key) ?? 0) + 1;
        rpc.dbCounts.set(key, count);
        const max = Number(args.p_max_requests);
        return { data: [{ allowed: count <= max, current_count: count, reset_at: new Date(Date.now() + 60_000).toISOString() }], error: null };
      }
      if (name === 'refund_rate_limit') {
        const count = rpc.dbCounts.get(key) ?? 0;
        if (count > 0) rpc.dbCounts.set(key, count - 1);
        return { data: null, error: null };
      }
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    },
  }),
}));

let rl: typeof import('./rate-limiter.ts');
const env: Record<string, string> = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }),
};

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  rl = await import('./rate-limiter.ts');
});

beforeEach(() => {
  rpc.checkFails = true;
  rpc.calls = [];
  rpc.dbCounts.clear();
});

const refundRpcs = () => rpc.calls.filter((c) => c.name === 'refund_rate_limit');

describe('rate limiter with a client, when check_rate_limit fails', () => {
  it('says it counted the call in memory', async () => {
    expect((await rl.rateLimit('f:source', 1, 60_000)).source).toBe('memory');
  });

  it('a memory token given back as memory frees the bucket and calls no RPC', async () => {
    expect((await rl.rateLimit('f:free', 1, 60_000)).allowed).toBe(true);
    await rl.refundRateLimit('f:free', 60_000, 'memory');
    expect((await rl.rateLimit('f:free', 1, 60_000)).allowed).toBe(true);
    expect(refundRpcs()).toEqual([]);
  });

  it('a held-back request that gives its own token back leaves the holder holding the bucket', async () => {
    const holder = await rl.rateLimit('f:lock', 1, 60_000);
    const heldBack = await rl.rateLimit('f:lock', 1, 60_000);
    expect([holder.allowed, heldBack.allowed]).toEqual([true, false]);
    await rl.refundRateLimit('f:lock', 60_000, heldBack.source);
    expect((await rl.rateLimit('f:lock', 1, 60_000)).allowed).toBe(false);
  });
});

describe('rate limiter with a client, when check_rate_limit works', () => {
  beforeEach(() => {
    rpc.checkFails = false;
  });

  it('says it counted the call in the database, and gives it back there', async () => {
    const taken = await rl.rateLimit('d:key', 1, 60_000);
    expect(taken.source).toBe('db');
    await rl.refundRateLimit('d:key', 60_000, taken.source);
    expect(refundRpcs()).toEqual([{ name: 'refund_rate_limit', args: { p_key: 'd:key', p_window_seconds: 60 } }]);
    expect((await rl.rateLimit('d:key', 1, 60_000)).allowed).toBe(true);
  });

  it('a give-back without a source still goes to the database (callers that do not pass it)', async () => {
    await rl.rateLimit('d:old', 1, 60_000);
    await rl.refundRateLimit('d:old', 60_000);
    expect(refundRpcs()).toHaveLength(1);
  });
});
