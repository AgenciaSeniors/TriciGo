// ============================================================
// TriciGo Driver — offline map packs
//
// Keeps the map of the driver's area on the phone, in the style their map
// draws. The work is done by createOfflineMapSync (@tricigo/utils), the same for
// both apps. Here is only what the driver app knows: where the driver is, the
// style of the map on screen and the native map.
// ============================================================

import { useEffect } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { getOnlineStatus, nearbyService } from '@tricigo/api';
import type { MapThemeName } from '@tricigo/utils/mapBrand';
import { createOfflineMapSync, keepOfflineLogsPrivate } from '@tricigo/utils/offlineMapSync';
import { useDrawableTheme } from '@tricigo/utils/useDrawableTheme';
import { recheckConnectivity } from '@/lib/connectivity';
import { styleOnScreen } from '@/lib/mapOnScreen';
import { useLocationStore } from '@/stores/location.store';
import { useOnlineStatus } from './useOnlineStatus';

const POLL_MS = 30_000;

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
/** Null on the web, and in a build without the native map or its token. */
const mapbox = (() => {
  if (Platform.OS === 'web' || !MAPBOX_TOKEN) return null;
  try {
    return require('@rnmapbox/maps').default;
  } catch {
    return null;
  }
})();

keepOfflineLogsPrivate(mapbox?.Logger);

const offlineMap = createOfflineMapSync({
  sdk: mapbox?.offlineManager ?? null,
  sdkReady: () => mapbox.setAccessToken(MAPBOX_TOKEN),
  storage: AsyncStorage,
  readPosition: () => {
    const { latitude, longitude } = useLocationStore.getState();
    return latitude == null || longitude == null ? null : { lat: latitude, lng: longitude };
  },
  // Never a style written here: a pack in one that no map draws is what left drivers without a map in #974.
  styleURL: styleOnScreen,
  isOnline: getOnlineStatus,
  watchNetwork: (heard) => NetInfo.addEventListener(({ isConnected }) => heard(isConnected !== false)),
  recheckNetwork: recheckConnectivity,
  lookUpRegion: ({ lat, lng }) => nearbyService.getOfflineRegionForPoint(lat, lng),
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
 * called in `onDidFinishLoadingStyle`.
 */
export function useDrawableMapTheme(wanted: MapThemeName): { mapTheme: MapThemeName; onStyleLoaded: () => void } {
  return useDrawableTheme(offlineMap, wanted, useOnlineStatus());
}
