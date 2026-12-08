// TG-91: a request of the shared client that gets no answer tells the app, so
// the rider app re-checks its connection and the "Sin conexión" banner shows
// within seconds (NetInfo alone could take a minute on a Wi-Fi without internet).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makeTimeoutFetch } from '../timeoutFetch';

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('makeTimeoutFetch onNetworkFailure', () => {
  it('is called when the request never reaches the server', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Network request failed')) as typeof fetch;
    const onNetworkFailure = vi.fn();
    const f = makeTimeoutFetch({ onNetworkFailure });

    await expect(f('https://x.supabase.co/rest/v1/rides')).rejects.toThrow('Network request failed');
    expect(onNetworkFailure).toHaveBeenCalledTimes(1);
  });

  it('is not called for an answer, even an error status', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 500 })) as typeof fetch;
    const onNetworkFailure = vi.fn();
    await makeTimeoutFetch({ onNetworkFailure })('https://x.supabase.co/rest/v1/rides');
    expect(onNetworkFailure).not.toHaveBeenCalled();
  });

  it('is not called for a 429 on a token renewal: an answer turned into an error is not a lost connection', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{}', { status: 429 })) as typeof fetch;
    const onNetworkFailure = vi.fn();
    const err = await makeTimeoutFetch({ onNetworkFailure })(
      'https://x.supabase.co/auth/v1/token?grant_type=refresh_token',
      { method: 'POST' },
    ).catch((e: unknown) => e);
    expect((err as Error).name).toBe('RefreshRateLimitedError');
    expect(onNetworkFailure).not.toHaveBeenCalled();
  });

  it('is not called when the caller aborted the request', async () => {
    const controller = new AbortController();
    globalThis.fetch = vi.fn((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    ) as unknown as typeof fetch;
    const onNetworkFailure = vi.fn();
    const pending = makeTimeoutFetch({ onNetworkFailure })('https://x.supabase.co/rest/v1/rides', { signal: controller.signal });
    controller.abort();

    await expect(pending).rejects.toThrow();
    expect(onNetworkFailure).not.toHaveBeenCalled();
  });

  it('a listener that throws does not replace the request error', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new TypeError('Network request failed')) as typeof fetch;
    const f = makeTimeoutFetch({ onNetworkFailure: () => { throw new Error('boom'); } });
    await expect(f('https://x.supabase.co/rest/v1/rides')).rejects.toThrow('Network request failed');
  });
});
