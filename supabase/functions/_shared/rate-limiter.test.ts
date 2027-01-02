import { beforeAll, describe, expect, it, vi } from 'vitest';

// The in-memory fallback, used when there is no service client (no SUPABASE_URL here)
// or check_rate_limit fails. It must count like check_rate_limit (00105), which
// increments on every call, denied or not: callers give a denied request's token back
// (send-sms-otp's send lock does), and that give-back must not remove the token of the
// request that holds the bucket.
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => null }));

let rl: typeof import('./rate-limiter.ts');

beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: () => undefined } });
  rl = await import('./rate-limiter.ts');
});

describe('rate limiter, in-memory fallback', () => {
  it('allows up to the limit and denies the next one', async () => {
    expect((await rl.rateLimit('t:limit', 2, 60_000)).allowed).toBe(true);
    expect((await rl.rateLimit('t:limit', 2, 60_000)).allowed).toBe(true);
    expect((await rl.rateLimit('t:limit', 2, 60_000)).allowed).toBe(false);
  });

  it('a denied request that gives its token back leaves the holder holding the bucket', async () => {
    expect((await rl.rateLimit('t:lock', 1, 60_000)).allowed).toBe(true); // holder
    expect((await rl.rateLimit('t:lock', 1, 60_000)).allowed).toBe(false); // held back
    await rl.refundRateLimit('t:lock', 60_000); // the held-back request gives its own back
    expect((await rl.rateLimit('t:lock', 1, 60_000)).allowed).toBe(false);
  });

  it('frees the bucket when the holder gives its token back too', async () => {
    expect((await rl.rateLimit('t:free', 1, 60_000)).allowed).toBe(true);
    expect((await rl.rateLimit('t:free', 1, 60_000)).allowed).toBe(false);
    await rl.refundRateLimit('t:free', 60_000);
    await rl.refundRateLimit('t:free', 60_000);
    expect((await rl.rateLimit('t:free', 1, 60_000)).allowed).toBe(true);
  });
});
