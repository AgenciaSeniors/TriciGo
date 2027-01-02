// TG-115 (cross-review pr1488-tg115-v2, B2): the shared fetch's deadline covers the
// body, not only the headers. A server that sends its headers and then stops sending
// the body left `functions.invoke` waiting forever wherever fetch streams the body
// (web, tests), and the code screen could not be left while it waited.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTimeoutFetch } from '../timeoutFetch';

const realFetch = globalThis.fetch;
const FUNCTION_URL = 'https://x.supabase.co/functions/v1/verify-otp';
const READ_URL = 'https://x.supabase.co/rest/v1/rides';

/** A fetch that answers with headers at once and a JSON body that never finishes. */
function stalledBodyFetch() {
  return vi.fn((_input: unknown, init?: RequestInit) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"session":'));
        init?.signal?.addEventListener('abort', () =>
          controller.error(new DOMException('The operation was aborted.', 'AbortError')));
      },
    });
    return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
  }) as unknown as typeof fetch;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = realFetch;
});

describe('makeTimeoutFetch deadline over the body', () => {
  it('cuts a body that stops arriving at the deadline, and reports the lost connection', async () => {
    globalThis.fetch = stalledBodyFetch();
    const onNetworkFailure = vi.fn();
    const res = await makeTimeoutFetch({ onNetworkFailure })(FUNCTION_URL, { method: 'POST' });

    const reading = res.json();
    const outcome = reading.then(() => 'resolved', (e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(119_000);
    expect(onNetworkFailure).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await outcome).toBe('AbortError');
    expect(onNetworkFailure).toHaveBeenCalledTimes(1);
  });

  it('a read request gets the short deadline over its body too', async () => {
    globalThis.fetch = stalledBodyFetch();
    const res = await makeTimeoutFetch()(READ_URL);
    const outcome = res.text().then(() => 'resolved', (e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await outcome).toBe('AbortError');
  });

  it('a body read in time clears the deadline', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('{"ok":true}', { status: 200 })) as typeof fetch;
    const onNetworkFailure = vi.fn();
    const res = await makeTimeoutFetch({ onNetworkFailure })(READ_URL);

    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onNetworkFailure).not.toHaveBeenCalled();
  });

  it('a caller that aborts while the body arrives is not a lost connection', async () => {
    globalThis.fetch = stalledBodyFetch();
    const onNetworkFailure = vi.fn();
    const caller = new AbortController();
    const res = await makeTimeoutFetch({ onNetworkFailure })(READ_URL, { signal: caller.signal });

    const outcome = res.json().then(() => 'resolved', (e: Error) => e.name);
    caller.abort();
    expect(await outcome).toBe('AbortError');
    expect(onNetworkFailure).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the deadline still covers a server that never sends its headers', async () => {
    globalThis.fetch = vi.fn((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
    ) as unknown as typeof fetch;
    const onNetworkFailure = vi.fn();
    const pending = makeTimeoutFetch({ onNetworkFailure })(READ_URL).then(() => 'resolved', (e: Error) => e.name);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toBe('AbortError');
    expect(onNetworkFailure).toHaveBeenCalledTimes(1);
  });
});
