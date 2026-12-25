// ============================================================
// TriciGo Driver — Theme Store (persisted with AsyncStorage)
// ============================================================

import { useEffect } from 'react';
import { Appearance } from 'react-native';
import { useStore } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createThemeStore, type ThemeMode, type ContextMode } from '@tricigo/theme';

const THEME_STORAGE_KEY = '@tricigo/theme_mode';

// Singleton store instance — driver uses forced dark backgrounds via Screen bg="dark"
// but NativeWind stays in light mode so color="inverse" gives white text.
const themeStore = createThemeStore('light');

/**
 * The driver app has no theme picker, so a theme saved by an older build must
 * not decide the scheme: its profile cards are white (`theme="light"`), and with
 * a saved dark theme the text inside them followed NativeWind's dark scheme and
 * was near white on white, 1.03 to 1.05:1 (TG-358). The app stays light; the
 * screens that are meant to be dark (map, home, active trip) force their own
 * colors and never read this scheme. The stale value is cleared so it cannot
 * come back if a picker is added later.
 */
export async function restoreSavedTheme(): Promise<void> {
  try {
    const stored = await AsyncStorage.getItem(THEME_STORAGE_KEY);
    if (stored !== null && stored !== 'light') await AsyncStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    // Unreadable storage leaves the default light theme.
  }
  themeStore.getState().setMode('light');
}

void restoreSavedTheme();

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
 * Set context mode ('map' forces dark, 'standard' respects user preference).
 * Not persisted — resets to 'standard' on app restart.
 */
export function setContextMode(mode: ContextMode) {
  themeStore.getState().setContextMode(mode);
}

/**
 * Hook that syncs system appearance changes with the theme store.
 * Call this once in the root layout.
 */
export function useSystemThemeSync() {
  useEffect(() => {
    const subscription = Appearance.addChangeListener(({ colorScheme }) => {
      themeStore.getState().setSystemScheme((colorScheme ?? 'light') as 'light' | 'dark');
    });
    return () => subscription.remove();
  }, []);
}

export { themeStore };
