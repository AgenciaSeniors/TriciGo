import { describe, it, expect, vi } from 'vitest';
import { isRejectedUserToken, makeSessionRecovery } from '../sessionRecovery';

const BASE = 'https://example.supabase.co';
const KEY = 'sb_publishable_test';
const USER_JWT = 'eyJhbGciOiJFUzI1NiJ9.eyJzdWIiOiJ4In0.sig';

const userHeaders = () => new Headers({ apikey: KEY, Authorization: `Bearer ${USER_JWT}` });

describe('isRejectedUserToken', () => {
  it('is a 401 from PostgREST to a request that carried a user token', () => {
    expect(isRejectedUserToken(`${BASE}/rest/v1/rides?select=id`, { headers: userHeaders() }, 401)).toBe(true);
    expect(isRejectedUserToken(`${BASE}/rest/v1/rpc/driver_heartbeat`, { headers: userHeaders() }, 401)).toBe(true);
    // Plain objects work too: supabase-js passes a Headers, other callers may not.
    expect(
      isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: { apikey: KEY, authorization: `Bearer ${USER_JWT}` } }, 401),
    ).toBe(true);
  });

  it('is not a 401 to a request with only the publishable key', () => {
    const anon = new Headers({ apikey: KEY, Authorization: `Bearer ${KEY}` });
    expect(isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: anon }, 401)).toBe(false);
    // A legacy anon key is a JWT, but it is the apikey too.
    const legacy = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig';
    expect(
      isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: new Headers({ apikey: legacy, Authorization: `Bearer ${legacy}` }) }, 401),
    ).toBe(false);
    expect(isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: new Headers({ apikey: KEY, Authorization: 'Bearer nope' }) }, 401)).toBe(false);
    expect(isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: new Headers({ apikey: KEY }) }, 401)).toBe(false);
    expect(isRejectedUserToken(`${BASE}/rest/v1/rides`, undefined, 401)).toBe(false);
  });

  it('is not GoTrue, an Edge Function or Storage, which answer 401 for their own reasons', () => {
    for (const path of ['/auth/v1/token?grant_type=refresh_token', '/auth/v1/user', '/functions/v1/send-push', '/storage/v1/object/x']) {
      expect(isRejectedUserToken(`${BASE}${path}`, { headers: userHeaders() }, 401)).toBe(false);
    }
  });

  it('is not any other status', () => {
    for (const status of [200, 204, 400, 403, 404, 429, 500, 503]) {
      expect(isRejectedUserToken(`${BASE}/rest/v1/rides`, { headers: userHeaders() }, status)).toBe(false);
    }
  });
});

describe('makeSessionRecovery', () => {
  /** A refresh that stays open until the test resolves it. */
  function pendingRefresh() {
    let resolve: () => void = () => {};
    let reject: (e: unknown) => void = () => {};
    const refresh = vi.fn(
      () => new Promise<void>((res, rej) => {
        resolve = res;
        reject = rej;
      }),
    );
    return { refresh, resolve: () => resolve(), reject: (e: unknown) => reject(e) };
  }
  const settle = () => new Promise((r) => setTimeout(r, 0));

  it('runs one refresh for a burst of rejections', async () => {
    const { refresh, resolve } = pendingRefresh();
    let now = 1_000_000;
    const recover = makeSessionRecovery(refresh, () => now);
    recover();
    recover();
    now += 5_000;
    recover();
    expect(refresh).toHaveBeenCalledTimes(1);
    resolve();
    await settle();
    // Still inside the 30 s window after the first one started.
    recover();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('runs again once 30 s have passed since the last start', async () => {
    const refresh = vi.fn(async () => {});
    let now = 1_000_000;
    const recover = makeSessionRecovery(refresh, () => now);
    recover();
    await settle();
    now += 29_999;
    recover();
    expect(refresh).toHaveBeenCalledTimes(1);
    now += 1;
    recover();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('is not blocked for weeks by a clock that jumps back', async () => {
    const refresh = vi.fn(async () => {});
    let now = Date.UTC(2026, 11, 31, 22, 44); // phone set 35 days ahead
    const recover = makeSessionRecovery(refresh, () => now);
    recover();
    await settle();
    now = Date.UTC(2026, 10, 27, 1, 8); // back to the real date
    recover();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('frees the slot when the refresh fails, without throwing', async () => {
    const { refresh, reject } = pendingRefresh();
    let now = 1_000_000;
    const recover = makeSessionRecovery(refresh, () => now);
    recover();
    reject(new Error('offline'));
    await settle();
    now += 30_000;
    recover();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('survives a refresh that throws synchronously', async () => {
    const refresh = vi.fn(() => {
      throw new Error('boom');
    });
    let now = 1_000_000;
    const recover = makeSessionRecovery(refresh as unknown as () => Promise<unknown>, () => now);
    expect(() => recover()).not.toThrow();
    await settle();
    now += 30_000;
    recover();
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
