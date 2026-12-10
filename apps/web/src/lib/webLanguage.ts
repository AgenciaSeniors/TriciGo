// ============================================================
// The language of the web: the only place that asks @tricigo/i18n/web for a
// language (TG-62). Two callers: the provider, which applies the language
// saved in the browser on load (providers.tsx), and the settings, where the
// person picks one (profile/settings/page.tsx).
//
// English and Portuguese download the first time they are used, and the
// download can fail (no data) or be overtaken by a later request. Whatever
// happens:
// - <html lang> is the language in use;
// - the row the settings mark is the latest request while it downloads, and
//   the language in use otherwise (useSelectedWebLanguage);
// - the saved language (localStorage) is written only when a request applies
//   its language. A failed download leaves it as it was: the saved language
//   on load stays saved, so the next visit tries it again (Eduardo,
//   2026-12-09), and a choice in the settings that fails leaves the language
//   saved before it. A saved value the web does not have can never load, so
//   it is replaced by the language in use.
// Only the latest request does any of this: one that a later request
// overtook changes nothing, and its failure is told to nobody.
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
 * failed. Only an applied language is saved; a failed download leaves the
 * saved language, the page and <html lang> as they were, and calls
 * `onDownloadFailed`.
 */
async function request(lng: string, onDownloadFailed?: () => void): Promise<string | null> {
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
      // shows, and the row goes back to it when the pending mark is cleared
      // below. The saved language is not touched (see the header).
      document.documentElement.lang = i18n.language;
      onDownloadFailed?.();
      return null;
    }
    if (applied === null || !latest()) return null;
    document.documentElement.lang = applied;
    save(applied);
    return applied;
  } finally {
    if (latest()) {
      pending = null;
      notify();
    }
  }
}

/**
 * The person picked `lng` in the settings. Saved once it applies; if its
 * download fails, the language saved before stays. Resolves with the language
 * applied, or null (see request): only a non-null result is the person's
 * language to persist. `onDownloadFailed` runs when the download of the latest
 * choice failed, so the page can say why the mark went back; not when a later
 * request overtook this one.
 */
export function chooseWebLanguage(lng: string, onDownloadFailed?: () => void): Promise<string | null> {
  return request(lng, onDownloadFailed);
}

/**
 * On load: applies the language saved in the browser. A value the web does not
 * have is replaced at once by the language in use. A failed download keeps the
 * saved language for the next visit.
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
