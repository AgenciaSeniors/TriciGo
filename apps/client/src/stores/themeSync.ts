// ============================================================
// TriciGo Client — the theme store, NativeWind and the phone's appearance
// ============================================================

import { useEffect } from 'react';
import { Appearance, DeviceEventEmitter, Platform, TurboModuleRegistry, type TurboModule } from 'react-native';
import { useColorScheme } from 'nativewind';
import type { ThemeState } from '@tricigo/theme';
import { themeStore, useThemeStore } from './theme.store';

/** The scheme the app imposes on the phone's, or null while it follows the phone. */
function forcedScheme(state: ThemeState): 'light' | 'dark' | null {
  return state.mode === 'system' && state.contextMode === 'standard' ? null : state.resolvedScheme;
}

type NativeAppearance = TurboModule & { getColorScheme(): string | null };

/**
 * Stop forcing a scheme, so the app has the phone's again.
 *
 * NativeWind forces it with Appearance.setColorScheme, and from then on
 * Appearance reports the forced one: the phone's cannot be read until it is
 * released (TG-93). Not with NativeWind's own 'system': it passes null, and
 * since React Native 0.83 the value is 'unspecified' (Android's module does not
 * take null).
 */
function followPhone(setColorScheme: (scheme: 'light' | 'dark' | 'system') => void) {
  if (Platform.OS === 'web') {
    setColorScheme('system');
    themeStore.getState().setSystemScheme(Appearance.getColorScheme() === 'dark' ? 'dark' : 'light');
    return;
  }
  Appearance.setColorScheme('unspecified');
  // Appearance now answers 'unspecified' until the scheme changes, and so would
  // NativeWind and useColorScheme. Give them the one in use. If the phone has
  // the other one, releasing it makes the phone send its own event next.
  const inUse = TurboModuleRegistry.get<NativeAppearance>('Appearance')?.getColorScheme();
  if (inUse === 'light' || inUse === 'dark') {
    DeviceEventEmitter.emit('appearanceChanged', { colorScheme: inUse });
  }
}

/**
 * Keeps NativeWind, the phone's appearance and the theme store in step.
 * Call this once in the root layout.
 */
export function useThemeSync() {
  const forced = useThemeStore(forcedScheme);
  const { setColorScheme } = useColorScheme();

  // Before the effect below: releasing the scheme sends an event.
  useEffect(() => {
    const subscription = Appearance.addChangeListener(({ colorScheme }) => {
      // While a scheme is forced, the event only repeats it.
      if (forcedScheme(themeStore.getState()) !== null) return;
      if (colorScheme === 'light' || colorScheme === 'dark') {
        themeStore.getState().setSystemScheme(colorScheme);
      }
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (forced === null) followPhone(setColorScheme);
    else setColorScheme(forced);
  }, [forced, setColorScheme]);
}
