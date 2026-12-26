import { DefaultTheme, type Theme } from '@react-navigation/native';
import { cubanDark, cubanLight } from '@tricigo/theme';

/**
 * What the navigator paints behind every screen, for all the groups of routes at once.
 * React Navigation's own is a light gray (#F2F2F2): with the dark theme, coming back to the
 * home flashed almost white for a quarter of a second (iPhone 17, TG-457). Only the background
 * changes: the bars and headers set their own colors.
 */
const over = (background: string): Theme => ({ ...DefaultTheme, colors: { ...DefaultTheme.colors, background } });
const THEMES = { light: over(cubanLight.bg.paper), dark: over(cubanDark.bg.paper) };

export const navigationTheme = (scheme: 'light' | 'dark'): Theme => THEMES[scheme];
