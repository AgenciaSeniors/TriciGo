// @vitest-environment jsdom
// TG-273 B1: the company request lock works after the shared client removes navigator.locks.
import { expect, it, vi } from 'vitest';

const ALICE = '00000000-0000-4000-8000-0000000000a1';
const tails = new Map<string, Promise<unknown>>();
let held = 0;
let maxHeld = 0;
const locks = {
  request<T>(name: string, _o: unknown, fn: () => Promise<T>): Promise<T> {
    const next = (tails.get(name) ?? Promise.resolve()).catch(() => 0).then(async () => {
      maxHeld = Math.max(maxHeld, ++held);
      try { return await fn(); } finally { held--; }
    });
    tails.set(name, next.catch(() => 0));
    return next;
  },
};

it('claims with the browser lock and gives two concurrent tabs the same id', async () => {
  Object.defineProperty(window.navigator, 'locks', { value: locks, configurable: true, writable: true });
  vi.resetModules();
  const api = await import('../../index');
  expect((window.navigator as { locks?: unknown }).locks).toBeUndefined();
  const items = new Map<string, string>();
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const storage = {
    getItem: async (k: string) => { await tick(); return items.get(k) ?? null; },
    setItem: async (k: string, v: string) => { await tick(); items.set(k, v); },
    removeItem: async (k: string) => { items.delete(k); },
  };
  const tabA = api.corporateRequestKeys(storage, api.webLocks());
  const tabB = api.corporateRequestKeys(storage, api.webLocks());
  const [a, b] = await Promise.all([tabA.claim(ALICE), tabB.claim(ALICE)]);
  expect(a).toMatch(/^[0-9a-f-]{36}$/);
  expect(b).toBe(a);
  expect(maxHeld).toBe(1);
  // The cold import of the whole package index after resetModules is most of this test's time:
  // under CI load it went past the 5 s default (5043 ms on master, run 50585903110).
}, 30_000);
