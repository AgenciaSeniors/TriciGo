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
import NetInfo from '@react-native-community/netinfo';
import { getOnlineStatus, nearbyService } from '@tricigo/api';
import { mapStyleFor, type MapThemeName } from '@tricigo/utils/mapBrand';
import { createOfflineMapSync, keepOfflineLogsPrivate } from '@tricigo/utils/offlineMapSync';
import { useDrawableTheme } from '@tricigo/utils/useDrawableTheme';
import { getMapboxGL } from '@/lib/mapbox';
import { readCachedLocation } from '@/lib/userLocation';
import { themeStore } from '@/stores/theme.store';
import { useOnlineStatus } from './useOnlineStatus';

const POLL_MS = 45_000;

const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN;
/** Null on the web, and in a build without the native map or its token. */
const mapbox = Platform.OS === 'web' || !MAPBOX_TOKEN ? null : getMapboxGL();

keepOfflineLogsPrivate(mapbox?.Logger);

/** What NetInfo last found out. While it is asking (null) the app counts itself online, and a map would go for it. */
let reachable = true;

const offlineMap = createOfflineMapSync({
  sdk: mapbox?.offlineManager ?? null,
  sdkReady: () => mapbox.setAccessToken(MAPBOX_TOKEN),
  storage: AsyncStorage,
  // The rider app has no location store: its screens leave the last position here.
  readPosition: async () => {
    const at = await readCachedLocation();
    return at && { lat: at.latitude, lng: at.longitude };
  },
  styleURL: () => mapStyleFor(themeStore.getState().resolvedScheme),
  isOnline: () => reachable && getOnlineStatus(),
  watchNetwork: (heard) => NetInfo.addEventListener(({ isConnected, isInternetReachable }) => {
    reachable = isConnected !== false && (isInternetReachable ?? reachable);
    heard(isConnected !== false);
  }),
  recheckNetwork: () => void NetInfo.refresh().catch(() => {}),
  lookUpRegion: ({ lat, lng }) => nearbyService.getOfflineRegionForPoint(lat, lng),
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
