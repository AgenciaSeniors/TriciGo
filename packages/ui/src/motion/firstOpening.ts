// ============================================================
// Whether this phone still has to see the first opening (TG-457).
//
// No React Native in this file: plain modules and their tests import it.
// ============================================================

interface FirstOpeningStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

const KEY = '@tricigo/first_opening_seen';

/** Set only once the phone has said that it never saw it. */
let pending: FirstOpeningStorage | null = null;

/** Asks the phone. Nobody waits: with no answer in time it is the everyday opening. */
export function readFirstOpening(storage: FirstOpeningStorage): void {
  storage.getItem(KEY)
    .then((seen) => { if (seen === null) pending = storage; })
    .catch(() => {});
}

export function isFirstOpening(): boolean {
  return pending !== null;
}

/** It is on the screen. Not at its end: an app that dies in it must not repeat it. */
export function firstOpeningSeen(): void {
  const storage = pending;
  pending = null;
  void storage?.setItem(KEY, '1').catch(() => {});
}

export function resetFirstOpeningForTests(): void {
  pending = null;
}
