import { useCallback, useState, useSyncExternalStore } from 'react';
import type { MapThemeName } from './mapBrand';
import type { OfflineMapSync } from './offlineMapSync';
import { drawableMapTheme, type ThemeInCell } from './offlineRegion';

/**
 * The theme a map should draw: the one the person has, or, without signal, the
 * one of a pack that is on the phone (drawableMapTheme). Each app wraps it in
 * its `useDrawableMapTheme`.
 *
 * The map calls `onStyleLoaded` in `onDidFinishLoadingStyle`: that is how a map
 * that is already drawn keeps its colours when the signal drops.
 */
export function useDrawableTheme(
  packs: Pick<OfflineMapSync, 'subscribe' | 'getSnapshot'>,
  wanted: MapThemeName,
  online: boolean,
): { mapTheme: MapThemeName; onStyleLoaded: () => void } {
  const { cellKey, ready } = useSyncExternalStore(packs.subscribe, packs.getSnapshot, packs.getSnapshot);
  const [shown, setShown] = useState<ThemeInCell | null>(null);
  const mapTheme = drawableMapTheme({ wanted, online, cellKey, ready, shown });
  const onStyleLoaded = useCallback(() => {
    setShown((before) => (before?.theme === mapTheme && before.cellKey === cellKey ? before : { theme: mapTheme, cellKey }));
  }, [mapTheme, cellKey]);
  return { mapTheme, onStyleLoaded };
}
