// ============================================================
// TriciGo Client — Theme Store (persisted with AsyncStorage)
// ============================================================

import { useStore } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createThemeStore, type ThemeMode } from '@tricigo/theme';

const THEME_STORAGE_KEY = '@tricigo/theme_mode';

// Singleton store instance
const themeStore = createThemeStore('light');

// Load persisted theme on startup. "system" starts with the scheme on screen,
// and useThemeSync (themeSync.ts) brings the phone's.
AsyncStorage.getItem(THEME_STORAGE_KEY).then((stored) => {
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
  themeStore.getState().setMode(mode);
  AsyncStorage.setItem(THEME_STORAGE_KEY, mode).catch(() => {});
}

/**
 * Get the store instance directly (for non-React contexts).
 */
export { themeStore };
