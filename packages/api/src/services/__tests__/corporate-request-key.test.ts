import { describe, expect, it } from 'vitest';
import {
  CORPORATE_REQUEST_KEY_STORAGE_FAILED,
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
    expect(await keys.peek(ALICE)).toBe(first);
    await keys.clear(ALICE, first);
    expect(await keys.peek(ALICE)).toBeNull();
    expect(await keys.claim(ALICE)).not.toBe(first);
  });

  it('keeps one id per owner and never hands one owner another owner\'s id', async () => {
    const keys = corporateRequestKeys(memory());
    const alice = await keys.claim(ALICE);
    expect(await keys.peek(BOB)).toBeNull();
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

  it('uses the id another tab stored first', async () => {
    const store = memory();
    const other = newCorporateRequestId();
    const racing = {
      ...store,
      setItem: (k: string) => { store.items.set(k, JSON.stringify({ id: other, status: 'pending' })); },
    };
    expect(await corporateRequestKeys(racing).claim(ALICE)).toBe(other);
  });

  it('does not clear an id that is not the confirmed one', async () => {
    const store = memory();
    const keys = corporateRequestKeys(store);
    const id = await keys.claim(ALICE);
    await keys.clear(ALICE, newCorporateRequestId());
    expect(await keys.peek(ALICE)).toBe(id);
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
