// ============================================================
// The visitor's cookie choice on tricigo.com (TG-16).
//
// "all" lets the analytics run (PostHog, lib/webAnalytics.ts); "essential"
// keeps only what the site needs to work. No choice yet means "essential"
// until the visitor answers the banner (components/CookieConsent.tsx).
//
// The choice itself is stored in localStorage: remembering it is part of what
// the site needs, like the session. Every read and write is wrapped: a private
// window or blocked storage gives "no choice", and the banner asks again.
// ============================================================

export type ConsentChoice = 'all' | 'essential';

export const CONSENT_STORAGE_KEY = 'tricigo_cookie_consent';
/** Bump when the analytics change enough that a past "yes" no longer covers them. */
export const CONSENT_VERSION = 1;
/** Fired on window when the choice changes (detail: ConsentChoice | null). */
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

/** The stored choice, or null when there is none, it is from an older version or it cannot be read. */
export function readConsent(): ConsentChoice | null {
  try {
    const raw = storage()?.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredConsent>;
    if (parsed.v !== CONSENT_VERSION) return null;
    return parsed.choice === 'all' || parsed.choice === 'essential' ? parsed.choice : null;
  } catch {
    return null;
  }
}

function announce(choice: ConsentChoice | null): void {
  try {
    window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: choice }));
  } catch {
    // No window (server) or no CustomEvent: nothing listens anyway.
  }
}

/** Saves the choice and tells the page. The page applies it even if it could not be saved. */
export function writeConsent(choice: ConsentChoice): void {
  try {
    const value: StoredConsent = { v: CONSENT_VERSION, choice, at: new Date().toISOString() };
    storage()?.setItem(CONSENT_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // Blocked storage: the choice lasts until the page is closed.
  }
  announce(choice);
}

/** Forgets the choice, so the banner asks again (the "change my choice" button of /cookies). */
export function clearConsent(): void {
  try {
    storage()?.removeItem(CONSENT_STORAGE_KEY);
  } catch {
    // Nothing stored or storage blocked.
  }
  announce(null);
}
