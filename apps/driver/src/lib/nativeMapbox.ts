/** Optional native boundary: web and Expo Go may not have the Mapbox native module. */
export function loadNativeMapbox(): typeof import('@rnmapbox/maps').default | null {
  try {
    return require('@rnmapbox/maps').default;
  } catch {
    return null;
  }
}
