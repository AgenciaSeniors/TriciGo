// ============================================================
// TriciGo Driver — offline map packs
//
// Keeps the map of the driver's area on the phone, in the theme their maps
// draw. The work is done by createOfflineMapSync (@tricigo/utils), the same for
// both apps. Here is only what the driver app knows: where the driver is, the
// theme its maps draw and the native map.
// ============================================================

import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getOnlineStatus, nearbyService } from '@tricigo/api';
import { createOfflineMapSync, useDrawableTheme, type MapThemeName, type OfflineMapSdk } from '@tricigo/utils';
import { useLocationStore } from '@/stores/location.store';
import { useOnlineStatus } from './useOnlineStatus';

const POLL_MS = 30_000;

/** Null on the web and wherever the native map is not in the build. */
function nativeOfflineManager(): OfflineMapSdk | null {
  if (Platform.OS === 'web') return null;
  try {
    return require('@rnmapbox/maps').default.offlineManager;
  } catch {
    return null;
  }
}

/**
 * The theme the driver's maps draw. The maps say it themselves, by calling
 * useDrawableMapTheme, so a pack can never be in a style no map draws: that is
 * what left drivers without a map in #974. Until one says it, nothing is downloaded.
 */
let drawnByTheMaps: MapThemeName | null = null;

const offlineMap = createOfflineMapSync({
  sdk: nativeOfflineManager(),
  storage: AsyncStorage,
  readPosition: () => {
    const { latitude, longitude } = useLocationStore.getState();
    return latitude == null || longitude == null ? null : { lat: latitude, lng: longitude };
  },
  theme: () => drawnByTheMaps,
  isOnline: getOnlineStatus,
  lookUpRegion: ({ lat, lng }) => nearbyService.getOfflineRegionForPoint(lat, lng),
  styleLoadsApart: Platform.OS === 'ios',
});

/** Mount once at the app root. */
export function useDynamicOfflineMap(): void {
  useEffect(() => offlineMap.start(POLL_MS), []);
}

/**
 * The theme a map has to draw. With signal, `wanted` (the phone's). Without it,
 * the theme of a pack that is on the phone, so the map is never blank while
 * there is one.
 *
 *   const { mapTheme, onStyleLoaded } = useDrawableMapTheme(phoneTheme);
 *
 * `mapTheme` goes to both `mapStyleFor` and `MAP_THEME`, and `onStyleLoaded` is
 * called in `onDidFinishLoadingStyle`. This call is also what makes the driver's
 * packs follow the theme.
 */
export function useDrawableMapTheme(wanted: MapThemeName): { mapTheme: MapThemeName; onStyleLoaded: () => void } {
  useEffect(() => {
    drawnByTheMaps = wanted;
  }, [wanted]);
  return useDrawableTheme(offlineMap, wanted, useOnlineStatus());
}
