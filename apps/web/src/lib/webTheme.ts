// ============================================================
// The theme of the web (TG-125): one state for the whole page.
//
// The choice is 'light', 'dark' or 'system'. localStorage keeps the first two
// and nothing means 'system'. <html data-theme> always carries the resolved
// theme, 'light' or 'dark', never empty: the dark rules of globals.css and
// track.css are written for [data-theme="dark"], so a page without the
// attribute got light text on white panels when the phone was in dark mode.
//
// THEME_SCRIPT (themeScript.ts) writes the attribute from <head>, before the
// first paint. After that only setThemePreference() changes it, and the
// header, the settings page and the maps read it from here.
// ============================================================

import { useSyncExternalStore } from 'react';
import { DARK_QUERY, THEME_STORAGE_KEY } from './themeScript';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const listeners = new Set<() => void>();
// The choice of this visit when the browser does not let us save it.
let unsaved: ThemePreference | null = null;

function darkQuery(): MediaQueryList | null {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(DARK_QUERY)
    : null;
}

export function getThemePreference(): ThemePreference {
  if (unsaved) return unsaved;
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'dark' || saved === 'light' ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(): ResolvedTheme {
  const preference = getThemePreference();
  if (preference !== 'system') return preference;
  return darkQuery()?.matches ? 'dark' : 'light';
}

function applyAndNotify() {
  document.documentElement.setAttribute('data-theme', resolveTheme());
  listeners.forEach((listener) => listener());
}

export function setThemePreference(preference: ThemePreference) {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
    unsaved = null;
  } catch {
    unsaved = preference;
  }
  applyAndNotify();
}

/** The button of the header: the opposite of what is on screen, saved. */
export function toggleTheme() {
  setThemePreference(resolveTheme() === 'dark' ? 'light' : 'dark');
}

function onStorage(event: StorageEvent) {
  // key is null when the other tab cleared the whole storage.
  if (event.key === THEME_STORAGE_KEY || event.key === null) applyAndNotify();
}

let stopWatching: (() => void) | null = null;

/** Follows the system theme and the other tabs while something is subscribed. */
export function subscribeToTheme(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopWatching) {
    // Again here: if hydration fails, React builds <html> anew without it.
    document.documentElement.setAttribute('data-theme', resolveTheme());
    const query = darkQuery();
    // Safari before 14 has no addEventListener here: it keeps the theme of the load.
    query?.addEventListener?.('change', applyAndNotify);
    window.addEventListener('storage', onStorage);
    stopWatching = () => {
      query?.removeEventListener?.('change', applyAndNotify);
      window.removeEventListener('storage', onStorage);
    };
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stopWatching?.();
      stopWatching = null;
    }
  };
}

/** What the person chose. The server does not know it and renders 'system'. */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeToTheme, getThemePreference, () => 'system');
}

/**
 * The theme on screen, for what CSS cannot style (the maps). It is 'light' in
 * the server HTML: anything visible before hydration uses [data-theme] in CSS.
 */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeToTheme, resolveTheme, () => 'light');
}
