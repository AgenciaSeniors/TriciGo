// TG-273: one request id per logical company request.
//
// The id is created before the first network call. The form that created or
// adopted it keeps it for its whole life (corporate-request-flow.ts), so a
// retry from that form always sends the same id, whatever happens to the
// stored copy. The stored copy, under the draft owner's user id, is only a
// recovery pointer: it lets a reload, a remount, another tab or the other web
// route find a request whose response was lost. Only the opaque id and a
// status are stored, never the company name, a phone or the request body.
//
// Rules:
//   - Reading the pointer and creating it run under one lock per owner, so two
//     tabs that both read "empty" cannot store two different ids. On the web
//     the lock is navigator.locks (shared by every tab of the origin); in the
//     app, one JS runtime, an in-process lock is enough. Without a lock that
//     covers every consumer of the storage the send is refused
//     (CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE).
//   - A stored record that cannot be parsed is not "empty": it may be the
//     pointer of a request the server already committed. It is kept as is and
//     the send is refused (CORPORATE_REQUEST_KEY_CORRUPT). Nothing writes over
//     it or rotates it.
//   - If the id cannot be stored and read back, the form does not send
//     (CORPORATE_REQUEST_KEY_STORAGE_FAILED).
//   - The pointer is dropped only for its own id, after the screen shows the
//     matching confirmation.
//
// The request for a fleet follows the same rules under a name of its own
// (fleetRequestSubmission.ts, TG-18).
//
// Limit (documented in docs/qa/tg273-evidence.md): recovery is same device and
// same browser only. With local storage cleared, a new submission is a new
// request; nothing tries to match it to an old one by company data.

import { originalWebLockManager, type WebLockManager } from '../webLockManager';

export interface CorporateRequestKeyStore {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
}

/** Runs fn while no other holder of the same name (in any tab) runs. */
export interface CorporateRequestKeyLock {
  run<T>(name: string, fn: () => Promise<T>): Promise<T>;
}

export interface StoredCorporateRequestKey {
  id: string;
  status: 'pending';
}

/** What the pointer of an owner holds. */
export type CorporateRequestPointer =
  | { state: 'empty' }
  | { state: 'pending'; id: string }
  | { state: 'corrupt' }
  | { state: 'unreadable' };

export const CORPORATE_REQUEST_KEY_STORAGE_FAILED = 'CORPORATE_REQUEST_KEY_STORAGE_FAILED';
export const CORPORATE_REQUEST_KEY_CORRUPT = 'CORPORATE_REQUEST_KEY_CORRUPT';
export const CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE = 'CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE';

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

/** Empty only when nothing is stored; anything stored that is not a valid record is corrupt. */
function parse(raw: string | null): CorporateRequestPointer {
  if (raw === null || raw === undefined) return { state: 'empty' };
  try {
    const value = JSON.parse(raw) as Partial<StoredCorporateRequestKey> | null;
    if (value && typeof value === 'object' && value.status === 'pending' && isCorporateRequestId(value.id)) {
      return { state: 'pending', id: value.id };
    }
  } catch {
    // fall through
  }
  return { state: 'corrupt' };
}

function coded(code: string, message: string, cause?: unknown): Error {
  const error = new Error(message) as Error & { code: string; cause?: unknown };
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

const processTails = new WeakMap<object, Map<string, Promise<unknown>>>();
const RUNTIME = {};

/** One lock per scope (the storage) and name in this JS runtime, shared by every helper. */
export function processLock(scope: object = RUNTIME): CorporateRequestKeyLock {
  return {
    run<T>(name: string, fn: () => Promise<T>): Promise<T> {
      let tails = processTails.get(scope);
      if (!tails) processTails.set(scope, (tails = new Map()));
      const next = (tails.get(name) ?? Promise.resolve()).catch(() => undefined).then(fn);
      tails.set(name, next.catch(() => undefined));
      return next;
    },
  };
}

/**
 * The browser's LockManager, shared by every tab and worker of the origin.
 * client.ts removes navigator.locks on the web to keep GoTrueClient from
 * deadlocking, so the manager is read from the copy it saves first
 * (webLockManager.ts). When the browser has none, every run fails with
 * CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE: without it two tabs could store two
 * ids for one request.
 */
export function webLocks(getLocks: () => WebLockManager | undefined = originalWebLockManager): CorporateRequestKeyLock {
  return {
    async run<T>(name: string, fn: () => Promise<T>): Promise<T> {
      const locks = getLocks();
      if (!locks || typeof locks.request !== 'function') {
        throw coded(CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE, 'This browser cannot lock the company request id.');
      }
      return locks.request(name, { mode: 'exclusive' }, fn);
    },
  };
}

export function corporateRequestKeys(
  store: CorporateRequestKeyStore,
  lock: CorporateRequestKeyLock = processLock(store),
  /** Storage key of an owner's id: each kind of request has its own. */
  nameOf: (ownerId: string) => string = corporateRequestKeyName,
) {
  const read = async (name: string): Promise<CorporateRequestPointer> => {
    try {
      return parse(await store.getItem(name));
    } catch {
      return { state: 'unreadable' };
    }
  };
  const lockName = (ownerId: string) => `${nameOf(ownerId)}:lock`;

  /** What is stored, when it can be told: the id, or null for none. */
  const stored = async (name: string): Promise<string | null> => {
    const current = await read(name);
    if (current.state === 'corrupt') {
      throw coded(CORPORATE_REQUEST_KEY_CORRUPT, 'The stored company request id is unreadable.');
    }
    if (current.state === 'unreadable') {
      throw coded(CORPORATE_REQUEST_KEY_STORAGE_FAILED, 'The company request id could not be read.');
    }
    return current.state === 'pending' ? current.id : null;
  };

  /** Stores an id and reads it back. */
  const keep = async (name: string, id: string): Promise<string> => {
    try {
      const fresh: StoredCorporateRequestKey = { id, status: 'pending' };
      await store.setItem(name, JSON.stringify(fresh));
    } catch (err) {
      throw coded(CORPORATE_REQUEST_KEY_STORAGE_FAILED, 'The company request id could not be stored.', err);
    }
    const back = await read(name);
    if (back.state !== 'pending' || back.id !== id) {
      throw coded(CORPORATE_REQUEST_KEY_STORAGE_FAILED, 'The company request id could not be read back.');
    }
    return id;
  };

  return {
    /** What the owner's pointer holds now. Never writes. */
    peek(ownerId: string): Promise<CorporateRequestPointer> {
      return read(nameOf(ownerId));
    },

    /**
     * The id to send, under the owner's lock.
     * - With boundId (the id a form already holds): keeps it, and stores it as
     *   the pointer when none is stored, so a reload can still recover it. A
     *   pointer to another id is left alone (another draft is pending).
     * - Without: the stored id, or a new one stored and read back.
     * Throws CORPORATE_REQUEST_KEY_CORRUPT on a stored record it cannot parse
     * (it is kept), CORPORATE_REQUEST_KEY_STORAGE_FAILED when the pointer cannot
     * be read, stored or read back, CORPORATE_REQUEST_KEY_LOCK_UNAVAILABLE
     * without a lock. In every case the caller must not send.
     */
    claim(ownerId: string, boundId?: string): Promise<string> {
      const name = nameOf(ownerId);
      return lock.run(lockName(ownerId), async () => {
        const id = await stored(name);
        if (id) return boundId ?? id;
        return keep(name, boundId ?? newCorporateRequestId());
      });
    },

    /**
     * The id of the next request, when the server already decided the one of
     * this id: a new one, or the one another form stored meanwhile. Throws as
     * claim does, and then the caller must not send.
     */
    replace(ownerId: string, decidedId: string): Promise<string> {
      const name = nameOf(ownerId);
      return lock.run(lockName(ownerId), async () => {
        const id = await stored(name);
        return id && id !== decidedId ? id : keep(name, newCorporateRequestId());
      });
    },

    /** Drops the pointer only when it holds this id. Never touches a corrupt record or another id. */
    async clear(ownerId: string, id: string): Promise<void> {
      const name = nameOf(ownerId);
      try {
        await lock.run(lockName(ownerId), async () => {
          const current = await read(name);
          if (current.state === 'pending' && current.id === id) await store.removeItem(name);
        });
      } catch {
        // A stale pointer is harmless: the next mount looks it up and finds the account.
      }
    },
  };
}

export type CorporateRequestKeys = ReturnType<typeof corporateRequestKeys>;
