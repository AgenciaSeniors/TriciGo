import { useColorScheme as useNativewindColorScheme } from 'nativewind';

/**
 * The scheme a driver screen paints its page with. It is NativeWind's scheme,
 * the same one the shared headers and `Text` colors (`dark:` classes) follow,
 * so a page and its title can never disagree.
 *
 * react-native's useColorScheme reads Appearance.getColorScheme(), which
 * changes as soon as the app sets a scheme, while NativeWind moves only when
 * the phone sends its `change` event (and not while the app is in the
 * background). On an Android emulator with a dark theme saved by an older
 * build, the two answered differently: light paper with dark-mode (white)
 * titles, 1.05:1 (TG-358).
 */
export function usePageScheme(): 'light' | 'dark' {
  return useNativewindColorScheme().colorScheme === 'dark' ? 'dark' : 'light';
}
