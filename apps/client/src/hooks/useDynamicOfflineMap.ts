// ============================================================
// TriciGo Client — offline map packs
//
// Keeps the map of the rider's area on the phone, in the theme they use. The
// work is done by createOfflineMapSync (@tricigo/utils), the same for both
// apps. Here is only what the rider app knows: where the rider is, their
// theme and the native map.
// ============================================================

import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getOnlineStatus, nearbyService } from '@tricigo/api';
import { createOfflineMapSync, useDrawableTheme, type MapThemeName, type OfflineMapSdk } from '@tricigo/utils';
import { readCachedLocation } from '@/lib/userLocation';
import { themeStore } from '@/stores/theme.store';
import { useOnlineStatus } from './useOnlineStatus';

const POLL_MS = 45_000;

/** Null on the web and wherever the native map is not in the build. */
function nativeOfflineManager(): OfflineMapSdk | null {
  if (Platform.OS === 'web') return null;
  try {
    return require('@rnmapbox/maps').default.offlineManager;
  } catch {
    return null;
  }
}

const offlineMap = createOfflineMapSync({
  sdk: nativeOfflineManager(),
  storage: AsyncStorage,
  // The rider app has no location store: its screens leave the last position here.
  readPosition: async () => {
    const at = await readCachedLocation();
    return at && { lat: at.latitude, lng: at.longitude };
  },
  theme: () => themeStore.getState().resolvedScheme,
  isOnline: getOnlineStatus,
  lookUpRegion: ({ lat, lng }) => nearbyService.getOfflineRegionForPoint(lat, lng),
  styleLoadsApart: Platform.OS === 'ios',
});

/** Mount once at the app root. */
export function useDynamicOfflineMap(): void {
  useEffect(() => offlineMap.start(POLL_MS), []);
}

/**
 * The theme a map has to draw. With signal, `wanted`. Without it, the theme of a
 * pack that is on the phone, so the map is never blank while there is one.
 *
 *   const { mapTheme, onStyleLoaded } = useDrawableMapTheme(resolvedScheme);
 *
 * `mapTheme` goes to both `mapStyleFor` and `MAP_THEME`, and `onStyleLoaded` is
 * called in `onDidFinishLoadingStyle`.
 */
export function useDrawableMapTheme(wanted: MapThemeName): { mapTheme: MapThemeName; onStyleLoaded: () => void } {
  return useDrawableTheme(offlineMap, wanted, useOnlineStatus());
}
