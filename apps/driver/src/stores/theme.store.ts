// ============================================================
// TriciGo Driver — Theme Store (persisted with AsyncStorage)
// ============================================================

import { useEffect } from 'react';
import { AppState, Appearance, DeviceEventEmitter, Platform } from 'react-native';
import { createStore, useStore } from 'zustand';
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

// ── The phone's own theme ─────────────────────────────────────

type Scheme = 'light' | 'dark';

/**
 * The theme of the phone, for the map alone: it follows the phone (TG-8, decision D22)
 * while the rest of the app stays light (TG-358). It is read when the app starts, before
 * the layout forces the app's scheme; `useSystemThemeSync` keeps it up to date.
 */
export const phoneSchemeStore = createStore<{ scheme: Scheme }>(() => ({
  scheme: Appearance.getColorScheme() === 'dark' ? 'dark' : 'light',
}));

/** The phone's theme. Not react-native's useColorScheme: here that one answers the app's. */
export function usePhoneScheme(): Scheme {
  return useStore(phoneSchemeStore, (s) => s.scheme);
}

/** A phone in the other theme says so within a frame or two; a busy one needs longer. */
const PHONE_ANSWER_MS = 1000;
/**
 * A phone that goes dark at sunset does it with the app open, and says nothing. A map that
 * changes some minutes after the phone is fine; asking all the time is not.
 */
const PHONE_SCHEDULE_MS = 5 * 60_000;

/**
 * Keeps `usePhoneScheme` up to date. Call this once in the root layout.
 *
 * The layout forces the app's scheme on the phone, and from then on the phone sends no
 * change and React Native answers the forced one. To know the phone's again it has to be
 * released for a moment: a phone in the other theme answers with its own, and the app's is
 * forced back in the same turn, so no screen is drawn with it. Asked when the driver can
 * have changed it (on coming back to the app and, on Android, when the notification shade
 * closes over it) and, for the phone's own schedule, every few minutes while the app is in
 * front: a trip at dusk goes on for a long time without either of the two.
 */
export function useSystemThemeSync() {
  useEffect(() => {
    const appScheme = () => themeStore.getState().resolvedScheme;

    if (Platform.OS === 'web') {
      // Nothing is forced on a browser: its changes arrive by themselves.
      const subscription = Appearance.addChangeListener(({ colorScheme }) => {
        phoneSchemeStore.setState({ scheme: colorScheme === 'dark' ? 'dark' : 'light' });
      });
      return () => subscription.remove();
    }

    let waiting: ReturnType<typeof setTimeout> | null = null;
    /** What NativeWind and react-native's hook read, whatever the phone just sent. */
    const tellTheApp = () => DeviceEventEmitter.emit('appearanceChanged', { colorScheme: appScheme() });

    const answered = (scheme: Scheme) => {
      if (waiting !== null) clearTimeout(waiting);
      waiting = null;
      phoneSchemeStore.setState({ scheme });
      Appearance.setColorScheme(appScheme());
      tellTheApp();
    };
    const ask = () => {
      if (waiting !== null) return;
      // No answer: the phone has the same theme as the app.
      waiting = setTimeout(() => answered(appScheme()), PHONE_ANSWER_MS);
      Appearance.setColorScheme('unspecified');
      tellTheApp();
    };

    // The app only ever forces its own scheme, so another one is the phone's, also when it
    // comes after the wait.
    const heard = Appearance.addChangeListener(({ colorScheme }) => {
      if ((colorScheme === 'light' || colorScheme === 'dark') && colorScheme !== appScheme()) answered(colorScheme);
    });
    const cameBack = AppState.addEventListener('change', (state) => { if (state === 'active') ask(); });
    const schedule = setInterval(() => { if (AppState.currentState === 'active') ask(); }, PHONE_SCHEDULE_MS);
    const shadeClosed = Platform.OS === 'android' ? AppState.addEventListener('focus', ask) : null;
    return () => {
      heard.remove();
      cameBack.remove();
      clearInterval(schedule);
      shadeClosed?.remove();
      if (waiting !== null) {
        clearTimeout(waiting);
        Appearance.setColorScheme(appScheme());
      }
    };
  }, []);
}

export { themeStore };
