import { describe, expect, it } from 'vitest';
import {
  CORPORATE_REQUEST_KEY_CORRUPT,
  CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE,
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
  processLock,
  webLocks,
  corporateRequestKeyName,
  corporateRequestKeys,
  isCorporateRequestId,
  newCorporateRequestId,
  type CorporateRequestKeyStore,
} from '../corporate-request-key';

const ALICE = '00000000-0000-4000-8000-0000000000a1';
const BOB = '00000000-0000-4000-8000-0000000000b2';

function memory(): CorporateRequestKeyStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k) => items.get(k) ?? null,
    setItem: (k, v) => { items.set(k, v); },
    removeItem: (k) => { items.delete(k); },
  };
}

describe('corporateRequestKeys (TG-273)', () => {
  it('creates a version 4 UUID and reuses it until cleared', async () => {
    const store = memory();
    const keys = corporateRequestKeys(store);
    const first = await keys.claim(ALICE);
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await keys.claim(ALICE)).toBe(first);
    expect(await keys.peek(ALICE)).toEqual({ state: 'pending', id: first });
    await keys.clear(ALICE, first);
    expect(await keys.peek(ALICE)).toEqual({ state: 'empty' });
    expect(await keys.claim(ALICE)).not.toBe(first);
  });

  it('keeps one id per owner and never hands one owner another owner\'s id', async () => {
    const keys = corporateRequestKeys(memory());
    const alice = await keys.claim(ALICE);
    expect(await keys.peek(BOB)).toEqual({ state: 'empty' });
    expect(await keys.claim(BOB)).not.toBe(alice);
  });

  it('stores only the opaque id and a status', async () => {
    const store = memory();
    const id = await corporateRequestKeys(store).claim(ALICE);
    expect(JSON.parse(store.items.get(corporateRequestKeyName(ALICE))!)).toEqual({ id, status: 'pending' });
  });

  it('throws CORPORATE_REQUEST_KEY_STORAGE_FAILED when the id cannot be stored or read back', async () => {
    const failing = { ...memory(), setItem: () => { throw new Error('QuotaExceededError'); } };
    await expect(corporateRequestKeys(failing).claim(ALICE)).rejects.toMatchObject({ code: CORPORATE_REQUEST_KEY_STORAGE_FAILED });
    const dropping = { ...memory(), setItem: () => {} };
    await expect(corporateRequestKeys(dropping).claim(ALICE)).rejects.toMatchObject({ code: CORPORATE_REQUEST_KEY_STORAGE_FAILED });
  });

  it('does not clear an id that is not the confirmed one', async () => {
    const store = memory();
    const keys = corporateRequestKeys(store);
    const id = await keys.claim(ALICE);
    await keys.clear(ALICE, newCorporateRequestId());
    expect(await keys.peek(ALICE)).toEqual({ state: 'pending', id });
  });

  it('keeps a bound id and stores it as the pointer when none is stored', async () => {
    const store = memory();
    const keys = corporateRequestKeys(store);
    const bound = newCorporateRequestId();
    expect(await keys.claim(ALICE, bound)).toBe(bound);
    expect(await keys.peek(ALICE)).toEqual({ state: 'pending', id: bound });
    // Another draft is pending: the bound id is still the one sent, the other pointer stays.
    const other = newCorporateRequestId();
    store.items.set(corporateRequestKeyName(ALICE), JSON.stringify({ id: other, status: 'pending' }));
    expect(await keys.claim(ALICE, bound)).toBe(bound);
    expect(await keys.peek(ALICE)).toEqual({ state: 'pending', id: other });
  });

  it('does not clear a corrupt record', async () => {
    const store = memory();
    store.items.set(corporateRequestKeyName(ALICE), '{"id":"844143cf-f748');
    await corporateRequestKeys(store).clear(ALICE, newCorporateRequestId());
    expect(store.items.get(corporateRequestKeyName(ALICE))).toBe('{"id":"844143cf-f748');
  });

  it('builds UUIDs without crypto.randomUUID', () => {
    const original = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: original.getRandomValues.bind(original) }, configurable: true });
    try {
      const id = newCorporateRequestId();
      expect(isCorporateRequestId(id)).toBe(true);
      expect(id[14]).toBe('4');
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: original, configurable: true });
    }
  });
});

// B6 of the review: a record that exists but cannot be read is not "no key".
describe('a corrupt stored record (TG-273, B6)', () => {
  const pending = '844143cf-f748-419d-bf4c-b6431ce7fb3f';
  const cases: Array<[string, string]> = [
    ['truncated JSON', `{"id":"${pending}","sta`],
    ['an invalid UUID', JSON.stringify({ id: 'not-a-uuid', status: 'pending' })],
    ['an inconsistent record', JSON.stringify({ id: pending, status: 'done' })],
    ['a JSON value that is not a record', 'null'],
  ];
  it.each(cases)('%s blocks the claim and is never overwritten', async (_label, raw) => {
    const store = memory();
    const name = corporateRequestKeyName(ALICE);
    store.items.set(name, raw);
    let writes = 0;
    const counting = { ...store, setItem: (k: string, v: string) => { writes += 1; store.items.set(k, v); } };
    const keys = corporateRequestKeys(counting);
    expect(await keys.peek(ALICE)).toEqual({ state: 'corrupt' });
    await expect(keys.claim(ALICE)).rejects.toMatchObject({ code: CORPORATE_REQUEST_KEY_CORRUPT });
    await expect(keys.claim(ALICE, newCorporateRequestId())).rejects.toMatchObject({ code: CORPORATE_REQUEST_KEY_CORRUPT });
    expect(writes).toBe(0);
    expect(store.items.get(name)).toBe(raw);
  });
});

// B1 of the review: two tabs share the storage and navigator.locks.
// A read sees the storage when it is called and answers after delayMs, so a
// slow tab can read "empty" while a fast one stores and reads back its id.
function asyncStore(items: Map<string, string>, delayMs = 0): CorporateRequestKeyStore {
  const later = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), delayMs));
  return {
    getItem: (k) => later(items.get(k) ?? null),
    setItem: async (k, v) => { items.set(k, v); await later(undefined); },
    removeItem: async (k) => { items.delete(k); await later(undefined); },
  };
}

function fakeLockManager() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, _options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T> {
      const prev = tails.get(name) ?? Promise.resolve();
      const next = prev.then(fn, fn);
      tails.set(name, next.then(() => undefined, () => undefined));
      return next;
    },
  };
}

describe('two consumers of one storage (TG-273, B1)', () => {
  it('both reading an empty storage before either writes still get one id', async () => {
    const items = new Map<string, string>();
    const locks = fakeLockManager();
    // Two tabs: their own key helpers, the same storage and the same lock manager.
    const tabA = corporateRequestKeys(asyncStore(items, 0), webLocks(() => locks));
    const tabB = corporateRequestKeys(asyncStore(items, 5), webLocks(() => locks));
    const [a, b] = await Promise.all([tabA.claim(ALICE), tabB.claim(ALICE)]);
    expect(a).toBe(b);
    expect(JSON.parse(items.get(corporateRequestKeyName(ALICE))!)).toEqual({ id: a, status: 'pending' });
  });

  it.each(['single-helper', 'shared-lock', 'independent-defaults'])('%s: one id (one request)', async (mode) => {
    const store = asyncStore(new Map(), 5);
    const lock = processLock();
    const a = corporateRequestKeys(store, mode === 'shared-lock' ? lock : undefined);
    const b = mode === 'single-helper' ? a : corporateRequestKeys(store, mode === 'shared-lock' ? lock : undefined);
    const ids = await Promise.all([a.claim(ALICE), b.claim(ALICE)]);
    expect(new Set(ids).size).toBe(1);
  });

  it('refuses to claim when the browser has no lock manager', async () => {
    const items = new Map<string, string>();
    const keys = corporateRequestKeys(asyncStore(items), webLocks(() => undefined));
    await expect(keys.claim(ALICE)).rejects.toMatchObject({ code: CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE });
    expect(items.size).toBe(0);
  });
});
