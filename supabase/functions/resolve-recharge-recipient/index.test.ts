import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rpc: vi.fn() }));
const limiter = vi.hoisted(() => ({
  rateLimit: vi.fn(),
  rateLimitResponse: (ms: number) => new Response(JSON.stringify({ error: 'Too many requests. Try again later.', retryAfterSec: Math.ceil(ms / 1000) }), { status: 429 }),
}));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: () => db }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);
const env: Record<string, string> = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEYS: JSON.stringify({ default: 'sb_secret_TESTtestTESTtestTESTtest01' }) };
let handler: (req: Request) => Promise<Response>;
const unexpected: string[] = [];
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', async (input: unknown) => { unexpected.push(String(input)); throw new Error(`Unexpected fetch: ${input}`); });
  await import('./index.ts');
});
beforeEach(() => {
  db.rpc.mockReset().mockResolvedValue({ data: [{ id: 'private-user-id', full_name: 'Ana Private Surname' }], error: null });
  limiter.rateLimit.mockReset().mockResolvedValue({ allowed: true, retryAfterMs: 0 });
  unexpected.length = 0;
});
afterEach(() => { expect(unexpected).toEqual([]); });
function call(phone: unknown = '+5355550101') {
  return handler(new Request('https://example.supabase.co/functions/v1/resolve-recharge-recipient', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '203.0.113.7, 192.0.2.1' }, body: JSON.stringify({ phone }),
  }));
}
describe('resolve-recharge-recipient handler', () => {
  it('enforces the per-IP rate limit without querying', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: false, retryAfterMs: 30000 });
    const res = await call();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'Too many requests. Try again later.', retryAfterSec: 30 });
    expect(limiter.rateLimit).toHaveBeenCalledWith('resolve-recipient:203.0.113.7', 20, 60000);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it.each(['1234567', 'invalid', '', null, 5355550101])('does not query invalid or short phone %s', async phone => {
    const res = await call(phone);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('fails closed on an RPC error even if data is present', async () => {
    db.rpc.mockResolvedValue({ data: [{ id: 'private-user-id', full_name: 'Ana Private Surname' }], error: { message: 'lookup unavailable' } });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
  });
  it('returns not found for an unknown phone', async () => {
    db.rpc.mockResolvedValue({ data: [], error: null });
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: false });
  });
  it('returns only the masked name, never the full name or id', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ found: true, fullName: 'Ana P.' });
    expect(db.rpc).toHaveBeenCalledWith('find_recipient_for_recharge', { p_phone: '+5355550101' });
  });
});
