// TG-273: client.ts removes navigator.locks on the web (GoTrueClient deadlocks
// on it). The company request id still needs the browser's cross-tab lock, so
// the manager is saved here first, on a registered symbol shared by every copy
// of this module.
export interface WebLockManager {
  request<T>(name: string, options: { mode: 'exclusive' }, fn: () => Promise<T>): Promise<T>;
}

const SLOT = Symbol.for('tricigo.originalWebLocks');
type Slot = { [SLOT]?: WebLockManager };

function current(): WebLockManager | undefined {
  const locks = (globalThis as { navigator?: { locks?: WebLockManager } }).navigator?.locks;
  return typeof locks?.request === 'function' ? locks : undefined;
}

/** Saves navigator.locks before something removes it. The first one saved stays. */
export function captureWebLockManager(): void {
  const slot = globalThis as Slot;
  slot[SLOT] ??= current();
}

/** The browser's LockManager, saved or still on navigator. */
export function originalWebLockManager(): WebLockManager | undefined {
  return (globalThis as Slot)[SLOT] ?? current();
}

captureWebLockManager();
