// @vitest-environment jsdom
// TG-273 B1: client.ts removes navigator.locks on the web. The company request
// lock must still use the browser's manager after the shared client loads.
import { beforeAll, describe, expect, it, vi } from 'vitest';

const ALICE = '00000000-0000-4000-8000-0000000000a1';

/** An exclusive LockManager shared by every "tab" of this test, like the browser's. */
function browserLocks() {
  const tails = new Map<string, Promise<unknown>>();
  let held = 0;
  let maxHeld = 0;
  return {
    get maxHeld() { return maxHeld; },
    request<T>(name: string, _opts: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T> {
      const prev = tails.get(name) ?? Promise.resolve();
      const next = prev.catch(() => undefined).then(async () => {
        held += 1;
        maxHeld = Math.max(maxHeld, held);
        try { return await fn(); } finally { held -= 1; }
      });
      tails.set(name, next.catch(() => undefined));
      return next;
    },
  };
}

/** localStorage-like storage shared by two tabs, slow enough that unlocked reads would race. */
function sharedStorage() {
  const items = new Map<string, string>();
  const tick = () => new Promise((r) => setTimeout(r, 5));
  return {
    items,
    getItem: async (k: string) => { await tick(); return items.get(k) ?? null; },
    setItem: async (k: string, v: string) => { await tick(); items.set(k, v); },
    removeItem: async (k: string) => { await tick(); items.delete(k); },
  };
}

const locks = browserLocks();

beforeAll(() => {
  Object.defineProperty(window.navigator, 'locks', { value: locks, configurable: true, writable: true });
});

describe('company request lock after the shared client loads (TG-273, B1)', () => {
  it('claims with the browser lock and gives two concurrent tabs the same id', async () => {
    vi.resetModules();
    expect(typeof (window.navigator as { locks?: unknown }).locks).toBe('object');
    const api = await import('../../index');
    // client.ts still removes it for GoTrueClient.
    expect((window.navigator as { locks?: unknown }).locks).toBeUndefined();

    const storage = sharedStorage();
    const tabA = api.corporateRequestKeys(storage, api.webLocks());
    const tabB = api.corporateRequestKeys(storage, api.webLocks());
    const [a, b] = await Promise.all([tabA.claim(ALICE), tabB.claim(ALICE)]);

    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b).toBe(a);
    expect(locks.maxHeld).toBe(1);
    expect(await tabA.peek(ALICE)).toEqual({ state: 'pending', id: a });
  });
});
