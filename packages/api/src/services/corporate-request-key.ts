// TG-273: one request id per logical company request.
//
// The id is created before the first network call and reused on every retry,
// timeout, reload or remount of the same draft, so the server (00793) can tell
// a replay from a new request. It is stored under the draft owner's user id:
// another account never reuses it. Only the opaque id and a status are stored,
// never the company name, a phone or the request body.
//
// Forms drop the id only after the user has seen the success state. If the id
// cannot be stored, the form does not send: an id that lives only in memory
// would be lost on reload, and the retry would register a second company.
//
// Limit (documented in docs/qa/tg273-evidence.md): recovery is same device and
// same browser only. With local storage cleared, a new submission is a new
// request; nothing tries to match it to an old one by company data.

export interface CorporateRequestKeyStore {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

export interface StoredCorporateRequestKey {
  id: string;
  status: 'pending';
}

export const CORPORATE_REQUEST_KEY_STORAGE_FAILED = 'CORPORATE_REQUEST_KEY_STORAGE_FAILED';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isCorporateRequestId(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/** Storage key of an owner's pending request id. Shared by both web routes. */
export function corporateRequestKeyName(ownerId: string): string {
  return `tricigo:corporate-request:${ownerId}`;
}

/** A random RFC 4122 version 4 UUID. Hermes may lack crypto.randomUUID. */
export function newCorporateRequestId(): string {
  const c = (globalThis as {
    crypto?: { randomUUID?: () => string; getRandomValues?: (a: Uint8Array) => Uint8Array };
  }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c?.getRandomValues) c.getRandomValues(bytes);
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parse(raw: string | null): StoredCorporateRequestKey | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredCorporateRequestKey>;
    return isCorporateRequestId(value.id) ? { id: value.id, status: 'pending' } : null;
  } catch {
    return null;
  }
}

function storageFailed(cause: unknown): Error {
  const error = new Error('The company request id could not be stored.');
  (error as Error & { code: string; cause: unknown }).code = CORPORATE_REQUEST_KEY_STORAGE_FAILED;
  (error as Error & { cause: unknown }).cause = cause;
  return error;
}

export function corporateRequestKeys(store: CorporateRequestKeyStore) {
  return {
    /** The owner's pending id, or null. A read that fails is null: nothing is sent from it. */
    async peek(ownerId: string): Promise<string | null> {
      try {
        return parse(await store.getItem(corporateRequestKeyName(ownerId)))?.id ?? null;
      } catch {
        return null;
      }
    },

    /**
     * The owner's pending id, creating and storing one if there is none.
     * Throws CORPORATE_REQUEST_KEY_STORAGE_FAILED when it cannot be stored and
     * read back: the caller must not send. Reading back after the write also
     * makes a second browser tab that wrote first win, so two tabs of the same
     * owner end up sending the same id.
     */
    async claim(ownerId: string): Promise<string> {
      const name = corporateRequestKeyName(ownerId);
      try {
        const existing = parse(await store.getItem(name));
        if (existing) return existing.id;
        const fresh: StoredCorporateRequestKey = { id: newCorporateRequestId(), status: 'pending' };
        await store.setItem(name, JSON.stringify(fresh));
        const stored = parse(await store.getItem(name));
        if (!stored) throw new Error('read back nothing');
        return stored.id;
      } catch (err) {
        throw storageFailed(err);
      }
    },

    /** Drops the id once its request is confirmed. Only the given id is dropped. */
    async clear(ownerId: string, id: string): Promise<void> {
      const name = corporateRequestKeyName(ownerId);
      try {
        const stored = parse(await store.getItem(name));
        if (stored && stored.id !== id) return;
        await store.removeItem(name);
      } catch {
        // A stale id is harmless: the next mount looks it up and finds the account.
      }
    },
  };
}

export type CorporateRequestKeys = ReturnType<typeof corporateRequestKeys>;
