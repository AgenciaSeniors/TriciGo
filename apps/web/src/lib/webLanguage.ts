// ============================================================
// The language of the web: the only place that asks @tricigo/i18n/web for a
// language (TG-62). Two callers: the provider, which applies the language
// saved in the browser on load (providers.tsx), and the settings, where the
// person picks one (profile/settings/page.tsx).
//
// English and Portuguese download the first time they are used, and the
// download can fail (no data) or be overtaken by a later request. Whatever
// happens, the page stays consistent with the language it actually shows:
// - <html lang> is the language in use;
// - the saved language (localStorage) is the latest request, and becomes the
//   language in use again when that request cannot be applied;
// - the row the settings mark is the latest request while it downloads, and
//   the language in use otherwise (useSelectedWebLanguage).
// Only the latest request does any of this: one that a later request
// overtook changes nothing.
// ============================================================

import { useSyncExternalStore } from 'react';
import { changeWebLanguage, i18n, isWebLanguage, type WebLanguage } from '@tricigo/i18n/web';

/** Where the web keeps the language the person picked. */
export const LANGUAGE_STORAGE_KEY = 'tricigo_language';

let lastRequest = 0;
// The language of the latest request while it has not ended. null = none pending.
let pending: WebLanguage | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

function readSaved(): string | null {
  try {
    return localStorage.getItem(LANGUAGE_STORAGE_KEY);
  } catch {
    return null; // storage blocked: nothing saved
  }
}

function save(lng: string) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, lng);
  } catch {
    // storage blocked: the language still applies to this visit
  }
}

/**
 * Switches the page to `lng`. Resolves with the language applied, or null when
 * nothing was applied: a later request overtook this one, or its download
 * failed. In both cases this function already left the page consistent.
 */
async function request(lng: string): Promise<string | null> {
  // Not a web language: ignored, like changeWebLanguage does, without
  // overtaking a pending request.
  if (!isWebLanguage(lng)) return i18n.language;
  const id = ++lastRequest;
  pending = lng;
  notify();
  const latest = () => lastRequest === id;
  try {
    let applied: string | null;
    try {
      applied = await changeWebLanguage(lng);
    } catch {
      if (!latest()) return null;
      // The download failed (no data): the page stays in the language it
      // shows. Show and keep that one, not the one that never arrived.
      save(i18n.language);
      document.documentElement.lang = i18n.language;
      return null;
    }
    if (applied === null || !latest()) return null;
    document.documentElement.lang = applied;
    return applied;
  } finally {
    if (latest()) {
      pending = null;
      notify();
    }
  }
}

/**
 * The person picked `lng` in the settings. Saved at once, so reloading while it
 * downloads asks for it again. Resolves with the language applied, or null
 * (see request): only a non-null result is the person's language to persist.
 */
export function chooseWebLanguage(lng: string): Promise<string | null> {
  if (isWebLanguage(lng)) save(lng);
  return request(lng);
}

/**
 * On load: applies the language saved in the browser. A value the web does not
 * have is replaced at once by the language in use. A failed download is
 * handled by request.
 */
export async function restoreSavedWebLanguage(): Promise<void> {
  const saved = readSaved();
  if (!saved || saved === 'es') return;
  if (!isWebLanguage(saved)) {
    save(i18n.language);
    return;
  }
  await request(saved);
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  i18n.on('languageChanged', onChange);
  return () => {
    listeners.delete(onChange);
    i18n.off('languageChanged', onChange);
  };
}

/** The language the settings mark: the one on its way while it downloads, the one in use otherwise. */
export function getSelectedWebLanguage(): string {
  return pending ?? i18n.language;
}

/** getSelectedWebLanguage, re-rendering when it changes. */
export function useSelectedWebLanguage(): string {
  return useSyncExternalStore(subscribe, getSelectedWebLanguage, () => 'es');
}
