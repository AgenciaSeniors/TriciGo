// jsdom has no navigator.locks; every browser the web supports does (Chrome
// 69, Firefox 96, Safari 15.4). The company request forms refuse to send
// without it (TG-273), so web screen tests get this in-memory one: one
// exclusive queue per lock name, shared by everything in the test, as the
// browser shares it between the tabs of an origin. removeWebLocks() takes it
// away for a test of a browser without it.
type Callback<T> = () => Promise<T>;

export interface FakeLockManager {
  request<T>(name: string, options: { mode: 'exclusive' }, fn: Callback<T>): Promise<T>;
}

export function fakeLockManager(): FakeLockManager {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, _options: { mode: 'exclusive' }, fn: Callback<T>): Promise<T> {
      const prev = tails.get(name) ?? Promise.resolve();
      const next = prev.then(() => fn(), () => fn());
      tails.set(name, next.then(() => undefined, () => undefined));
      return next;
    },
  };
}

export function installWebLocks(manager: FakeLockManager = fakeLockManager()): FakeLockManager {
  Object.defineProperty(globalThis.navigator, 'locks', { value: manager, configurable: true, writable: true });
  return manager;
}

export function removeWebLocks(): void {
  Object.defineProperty(globalThis.navigator, 'locks', { value: undefined, configurable: true, writable: true });
}
