import { withStyleOnScreen } from './mapOnScreen';

type NativeMapbox = typeof import('@rnmapbox/maps').default;

let mapbox: NativeMapbox | null | undefined;

/**
 * Optional native boundary: web and Expo Go may not have the Mapbox native module.
 * It is the library as it is, except that its MapView says which style it draws (mapOnScreen).
 */
export function loadNativeMapbox(): NativeMapbox | null {
  if (mapbox !== undefined) return mapbox;
  try {
    const library = require('@rnmapbox/maps').default as NativeMapbox;
    // On top of the library and not a copy of it: its parts are loaded when they are read.
    mapbox = Object.create(library, { MapView: { value: withStyleOnScreen(library.MapView), enumerable: true } }) as NativeMapbox;
  } catch {
    mapbox = null;
  }
  return mapbox;
}
