import { createHmac } from 'node:crypto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ getUser: vi.fn(), createClient: vi.fn() }));
const limiter = vi.hoisted(() => ({ rateLimit: vi.fn() }));
vi.mock('https://esm.sh/@supabase/supabase-js@2.108.2', () => ({ createClient: auth.createClient }));
vi.mock('../_shared/rate-limiter.ts', () => limiter);
const NOW = new Date('2026-12-04T12:00:00.999Z');
const SECRET = 'test-only-proxy-hmac-secret';
const env: Record<string, string> = { SUPABASE_URL: 'https://example.supabase.co', SUPABASE_ANON_KEY: 'test-anon', NETOPIA_PROXY_HMAC_SECRET: SECRET, NETOPIA_PROXY_HOST: 'proxy.example.com', NETOPIA_PROXY_PORT: '13128' };
let handler: (req: Request) => Promise<Response>;
const unexpected: string[] = [];
beforeAll(async () => {
  vi.stubGlobal('Deno', { env: { get: (key: string) => env[key] }, serve: (h: typeof handler) => { handler = h; } });
  vi.stubGlobal('fetch', async (input: unknown) => { unexpected.push(String(input)); throw new Error(`Unexpected fetch: ${input}`); });
  await import('./index.ts');
});
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(NOW);
  env.NETOPIA_PROXY_HMAC_SECRET = SECRET;
  auth.getUser.mockReset().mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  auth.createClient.mockReset().mockReturnValue({ auth: { getUser: auth.getUser } });
  limiter.rateLimit.mockReset().mockResolvedValue({ allowed: true });
  unexpected.length = 0;
});
afterEach(() => { vi.useRealTimers(); expect(unexpected).toEqual([]); });
function call(method = 'POST', authorization = 'Bearer test-token') {
  return handler(new Request('https://example.supabase.co/functions/v1/mint-netopia-proxy-credential', { method, headers: authorization ? { Authorization: authorization } : {} }));
}
async function rejected(status: number, error: string, method = 'POST', token?: string) {
  const res = await call(method, token);
  expect(res.status).toBe(status);
  expect(await res.json()).toEqual({ ok: false, error });
}
describe('mint-netopia-proxy-credential handler', () => {
  it.each(['GET', 'PUT', 'DELETE'])('rejects non-POST %s', async method => {
    await rejected(405, 'method not allowed', method);
    expect(auth.getUser).not.toHaveBeenCalled();
  });
  it('rejects missing HMAC configuration', async () => {
    delete env.NETOPIA_PROXY_HMAC_SECRET;
    await rejected(503, 'proxy auth not configured');
    expect(auth.getUser).not.toHaveBeenCalled();
  });
  it('requires a session token', async () => {
    await rejected(401, 'unauthorized', 'POST', '');
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(limiter.rateLimit).not.toHaveBeenCalled();
  });
  it.each(['error', 'no user'])('rejects an invalid token: %s', async mode => {
    auth.getUser.mockResolvedValue({ data: { user: mode === 'error' ? { id: 'user-1' } : null }, error: mode === 'error' ? { message: 'expired' } : null });
    await rejected(401, 'unauthorized');
    expect(auth.getUser).toHaveBeenCalledWith('test-token');
    expect(limiter.rateLimit).not.toHaveBeenCalled();
  });
  it('enforces the per-account mint limit', async () => {
    limiter.rateLimit.mockResolvedValue({ allowed: false });
    await rejected(429, 'rate_limited');
    expect(limiter.rateLimit).toHaveBeenCalledWith('mint-netopia-proxy:user-1', 10, 60000);
  });
  it('signs the exact ten-minute expiry with HMAC-SHA256', async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const body = await res.json();
    // Literal expiry, independently checked with Node crypto rather than the handler's Web Crypto.
    expect(body).toEqual({ ok: true, host: 'proxy.example.com', port: 13128, username: '1796386200', expiresAt: 1796386200,
      password: createHmac('sha256', SECRET).update('1796386200').digest('hex') });
    expect(body.password).not.toBe(createHmac('sha256', 'another-test-secret').update(body.username).digest('hex'));
    expect(auth.createClient).toHaveBeenCalledWith('https://example.supabase.co', 'test-anon', { global: { headers: { Authorization: 'Bearer test-token' } } });
    expect(auth.getUser).toHaveBeenCalledWith('test-token');
    expect(limiter.rateLimit).toHaveBeenCalledWith('mint-netopia-proxy:user-1', 10, 60000);
  });
});
