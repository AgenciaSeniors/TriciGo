// ============================================================
// The visitor's cookie choice on tricigo.com (TG-16).
//
// "all" lets the analytics run (PostHog, lib/webAnalytics.ts); "essential"
// keeps only what the site needs to work. No choice yet means "essential"
// until the visitor answers the banner (components/CookieConsent.tsx).
//
// The value in localStorage is the only truth, for every open tab. Nothing
// here or in the modules that use it remembers an "accepted": a copy in memory
// once turned PostHog back on after the consent was withdrawn in another tab.
// analyticsGrant() is the one answer to "may we measure now?" and reads the
// storage each time. If the browser does not let us read or write it, the
// answer is no, because a later "no" could not be kept.
// ============================================================

export type ConsentChoice = 'all' | 'essential';

export const CONSENT_STORAGE_KEY = 'tricigo_cookie_consent';
/** Written and removed at once, to know whether the storage works. */
const PROBE_KEY = 'tricigo_cookie_probe';
/** Bump when the analytics change enough that a past "yes" no longer covers them. */
export const CONSENT_VERSION = 1;
/** Fired on window when the choice changes in this tab. */
export const CONSENT_EVENT = 'tricigo:cookie-consent';

interface StoredConsent {
  v: number;
  choice: ConsentChoice;
  at: string;
}

function storedValue(): string | null {
  try {
    return window.localStorage.getItem(CONSENT_STORAGE_KEY);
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

/** Whether the browser stores and deletes what we ask, right now. */
function storageWorks(): boolean {
  try {
    const s = window.localStorage;
    s.setItem(PROBE_KEY, '1');
    const kept = s.getItem(PROBE_KEY) === '1';
    s.removeItem(PROBE_KEY);
    return kept;
  } catch {
    return false;
  }
}

/** The stored choice, or null when there is none, it is from an older version or it cannot be read. */
export function readConsent(): ConsentChoice | null {
  return parseChoice(storedValue());
}

/**
 * May we measure now? Returns a mark of the "Aceptar" that allows it, or null.
 * Everything that starts PostHog or sends with it asks here, every time.
 * Accepting again after a withdrawal, in any tab, gives another mark, so what
 * was captured under the first one is not covered by the second.
 */
export function analyticsGrant(): string | null {
  const raw = storedValue();
  return parseChoice(raw) === 'all' && storageWorks() ? raw : null;
}

/** Deletes the stored choice. Returns false when it is still there. */
function forget(): boolean {
  try {
    window.localStorage.removeItem(CONSENT_STORAGE_KEY);
    return window.localStorage.getItem(CONSENT_STORAGE_KEY) === null;
  } catch {
    return false;
  }
}

function announce(): void {
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

/** Saves the choice and tells the page. Returns false when it could not be saved: then there is no choice. */
export function writeConsent(choice: ConsentChoice): boolean {
  const value: StoredConsent = { v: CONSENT_VERSION, choice, at: new Date().toISOString() };
  const raw = JSON.stringify(value);
  let saved = false;
  try {
    window.localStorage.setItem(CONSENT_STORAGE_KEY, raw);
    saved = storedValue() === raw;
  } catch {
    // Blocked or full storage.
  }
  // An older answer must not stand in for the one that was not saved.
  if (!saved) forget();
  announce();
  return saved;
}

/** Forgets the choice, so the banner asks again (the "change my choice" button of /cookies). Returns false when it could not. */
export function clearConsent(): boolean {
  const gone = forget();
  announce();
  return gone;
}

/**
 * Calls back when the stored choice changes, here or in another tab. Coming
 * back to the page checks it too: a tab the browser had frozen, or a page
 * brought back by the back button, did not get the event. Returns the function
 * that stops listening.
 */
export function onConsentChange(callback: () => void): () => void {
  let known = storedValue();
  const here = () => {
    known = storedValue();
    callback();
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
