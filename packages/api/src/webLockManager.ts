// TG-273: the browser's own LockManager, kept for the code that needs a real
// cross-tab lock.
//
// client.ts removes navigator.locks on the web before any Supabase client is
// created (GoTrueClient deadlocks on it under Expo Web). The company request
// id (services/corporate-request-key.ts) still needs a lock shared by every
// tab of the origin, so the original manager is saved here first and read
// back from here. The copy lives on globalThis under a registered symbol so a
// second copy of this module (two bundles, an HMR reload) finds the same one.

/** The part of the browser's LockManager that the request id uses. */
export interface WebLockManager {
  request<T>(name: string, options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T>;
}

const SLOT = Symbol.for('tricigo.originalWebLocks');

type Slot = { [SLOT]?: WebLockManager };

function current(): WebLockManager | undefined {
  const locks = (globalThis as { navigator?: { locks?: WebLockManager } }).navigator?.locks;
  return locks && typeof locks.request === 'function' ? locks : undefined;
}

/** Saves navigator.locks, if any, before something removes it. Keeps the first one saved. */
export function captureWebLockManager(): void {
  const slot = globalThis as Slot;
  if (slot[SLOT]) return;
  const locks = current();
  if (locks) slot[SLOT] = locks;
}

/** The browser's LockManager: the saved one, or navigator.locks when nothing removed it. */
export function originalWebLockManager(): WebLockManager | undefined {
  return (globalThis as Slot)[SLOT] ?? current();
}

// A module that loads before client.ts also saves it.
captureWebLockManager();
