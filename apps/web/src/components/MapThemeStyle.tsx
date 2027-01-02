import { MAP_THEME_CSS } from '@/lib/map/theme';

/**
 * The colours of the map as CSS variables, for its pins and for the dots of the
 * page that stand for them. React keeps one copy however many times it is used.
 */
export function MapThemeStyle() {
  return <style href="tricigo-map-theme" precedence="default">{MAP_THEME_CSS}</style>;
}
