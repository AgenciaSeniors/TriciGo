import { MAP_THEME } from '@tricigo/utils';

/**
 * Behind the home and the trip, the land of their map: those two follow the phone's theme, and the
 * rest of the driver app is always light. Accepting a ride fades the trip in over this color; with
 * the page color, a dark phone went cream for 0.4 s before it (iPhone 17, TG-457).
 */
const MAP_SCENES = {
  light: { backgroundColor: MAP_THEME.light.base.land },
  dark: { backgroundColor: MAP_THEME.dark.base.land },
};

export const mapSceneStyle = (phoneScheme: 'light' | 'dark') => MAP_SCENES[phoneScheme];
