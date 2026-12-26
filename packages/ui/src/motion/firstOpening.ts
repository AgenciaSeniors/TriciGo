// ============================================================
// Whether this start plays the first opening (TG-457): once per phone.
//
// The phone remembers it before it is drawn, and only a phone that did remember
// plays it. The other way round, one with its storage full played it on every
// start. An app that dies in it does not repeat it either.
//
// No React Native in this file: plain modules and their tests import it.
// ============================================================

interface FirstOpeningStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<unknown>;
}

const KEY = '@tricigo/first_opening_seen';
const SEEN = '1';
/** Remembered and then not played: it is still to come. */
const TO_COME = '0';

/** Set once the phone has remembered it. */
let ready: FirstOpeningStorage | null = null;
/** This start already has its opening, one or the other. */
let chosen = false;

/** Asks the phone. Nobody waits: with no answer in time it is the everyday opening. */
export function readFirstOpening(storage: FirstOpeningStorage): void {
  void (async () => {
    if ((await storage.getItem(KEY)) === SEEN || chosen) return;
    await storage.setItem(KEY, SEEN);
    if (chosen) await storage.setItem(KEY, TO_COME);
    else ready = storage;
  })().catch(() => {});
}

export function isFirstOpening(): boolean {
  return ready !== null;
}

/** The opening of this start is on the screen. If it is not the first one, that one is still to come. */
export function openingChosen(first: boolean): void {
  const storage = ready;
  ready = null;
  chosen = true;
  if (!first) void storage?.setItem(KEY, TO_COME).catch(() => {});
}

export function resetFirstOpeningForTests(): void {
  ready = null;
  chosen = false;
}
