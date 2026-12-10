// ============================================================
// The visitor's cookie choice on tricigo.com (TG-16).
//
// "all" lets the analytics run (PostHog, lib/webAnalytics.ts); "essential"
// keeps only what the site needs to work. No choice yet means "essential"
// until the visitor answers the banner (components/CookieConsent.tsx).
//
// The choice itself is stored in localStorage: remembering it is part of what
// the site needs, like the session. Every read and write is wrapped: when the
// browser blocks the storage, the choice lives in this page until it closes.
//
// It is one choice for every open tab: onConsentChange also hears the other
// tabs, and analyticsGrant is asked again before each send, because a tab the
// browser had frozen hears about it late or never.
// ============================================================

export type ConsentChoice = 'all' | 'essential';

export const CONSENT_STORAGE_KEY = 'tricigo_cookie_consent';
/** Bump when the analytics change enough that a past "yes" no longer covers them. */
export const CONSENT_VERSION = 1;
/** Fired on window when the choice changes in this tab. */
export const CONSENT_EVENT = 'tricigo:cookie-consent';

interface StoredConsent {
  v: number;
  choice: ConsentChoice;
  at: string;
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** The choice of this page when the browser would not store it. */
let unsaved: ConsentChoice | null = null;
let unsavedAnswers = 0;
/** A stored choice the visitor changed here but the browser would not delete: it no longer counts. */
let undeleted: string | null = null;

function storedValue(): string | null {
  try {
    const raw = storage()?.getItem(CONSENT_STORAGE_KEY) ?? null;
    return raw === undeleted ? null : raw;
  } catch {
    return null;
  }
}

function parseChoice(raw: string | null): ConsentChoice | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredConsent>;
    if (parsed.v !== CONSENT_VERSION) return null;
    return parsed.choice === 'all' || parsed.choice === 'essential' ? parsed.choice : null;
  } catch {
    return null;
  }
}

/** The current choice, or null when there is none, it is from an older version or it cannot be read. */
export function readConsent(): ConsentChoice | null {
  const raw = storedValue();
  return raw === null ? unsaved : parseChoice(raw);
}

/**
 * What allows the analytics at this moment: a mark of that "Aceptar", or null.
 * Accepting again after a withdrawal, in any tab, gives another mark, so what
 * was captured under the first one is not covered by the second.
 */
export function analyticsGrant(): string | null {
  if (readConsent() !== 'all') return null;
  return storedValue() ?? `this page, answer ${unsavedAnswers}`;
}

function forget(): void {
  try {
    storage()?.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // Storage blocked.
  }
  undeleted = storedValue() ?? undeleted;
}

function announce(): void {
  try {
    window.dispatchEvent(new Event(CONSENT_EVENT));
  } catch {
    // No window (server): nothing listens anyway.
  }
}

/** Saves the choice and tells the page. The page applies it even if it could not be saved. */
export function writeConsent(choice: ConsentChoice): void {
  try {
    const value: StoredConsent = { v: CONSENT_VERSION, choice, at: new Date().toISOString() };
    storage()?.setItem(CONSENT_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Blocked or full storage: the choice lasts until the page is closed.
  }
  unsaved = null;
  if (parseChoice(storedValue()) !== choice) {
    forget();
    unsaved = choice;
    unsavedAnswers++;
  }
  announce();
}

/** Forgets the choice, so the banner asks again (the "change my choice" button of /cookies). */
export function clearConsent(): void {
  unsaved = null;
  forget();
  announce();
}

/**
 * Calls back with the new choice when it changes, here or in another tab.
 * Coming back to the page checks it too: a tab the browser had frozen, or a
 * page brought back by the back button, did not get the event. Returns the
 * function that stops listening.
 */
export function onConsentChange(callback: (choice: ConsentChoice | null) => void): () => void {
  let known = storedValue();
  const here = () => {
    known = storedValue();
    callback(readConsent());
  };
  const elsewhere = () => {
    if (storedValue() !== known) here();
  };
  const onStorage = (e: StorageEvent) => {
    // key is null when another tab cleared the whole storage.
    if (e.key === CONSENT_STORAGE_KEY || e.key === null) elsewhere();
  };
  window.addEventListener(CONSENT_EVENT, here);
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', elsewhere);
  document.addEventListener('visibilitychange', elsewhere);
  return () => {
    window.removeEventListener(CONSENT_EVENT, here);
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', elsewhere);
    document.removeEventListener('visibilitychange', elsewhere);
  };
}
