// ============================================================
// TriciGo Client — Theme Store (persisted with AsyncStorage)
// ============================================================

import { Appearance } from 'react-native';
import { useStore } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createThemeStore, type ThemeMode } from '@tricigo/theme';

const THEME_STORAGE_KEY = '@tricigo/theme_mode';

// Singleton store instance. Whoever never chose follows the phone (TG-93): it
// starts with the phone's scheme, and useThemeSync (themeSync.ts) keeps it.
const themeStore = createThemeStore('system');
themeStore.getState().setSystemScheme(Appearance.getColorScheme() === 'dark' ? 'dark' : 'light');

// A choice made while the single startup read is pending takes precedence,
// even when the rider switches back to the initial 'system' mode.
let hasChosenMode = false;
AsyncStorage.getItem(THEME_STORAGE_KEY).then((stored) => {
  if (hasChosenMode) return;
  if (stored === 'light' || stored === 'dark' || stored === 'system') {
    themeStore.getState().setMode(stored);
  }
}).catch(() => {});

/**
 * Hook to access and control the theme.
 */
export function useThemeStore<T>(selector: (state: ReturnType<typeof themeStore.getState>) => T): T {
  return useStore(themeStore, selector);
}

/**
 * Set theme mode and persist to AsyncStorage.
 */
export function setThemeMode(mode: ThemeMode) {
  hasChosenMode = true;
  themeStore.getState().setMode(mode);
  AsyncStorage.setItem(THEME_STORAGE_KEY, mode).catch(() => {});
}

/**
 * Get the store instance directly (for non-React contexts).
 */
export { themeStore };
