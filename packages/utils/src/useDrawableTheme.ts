import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { MapThemeName } from './mapBrand';
import type { OfflineMapSync } from './offlineMapSync';
import { drawableMapTheme, type ThemeInCell } from './offlineRegion';

/**
 * A style that is on the phone loads in a second or two, in more on a slow phone, and a map can
 * wait five for the network before it asks for it (the driver's useMapboxReady).
 */
const STYLE_LOADS_IN_MS = 15_000;

/**
 * The theme a map should draw: the one the person has, or, without signal, the
 * one of a pack that is on the phone (drawableMapTheme). Each app wraps it in
 * its `useDrawableMapTheme`.
 *
 * The map calls `onStyleLoaded` in `onDidFinishLoadingStyle`. That is how a map
 * that is already drawn keeps its colours when the signal drops, and how the
 * packs learn whether a style is on the phone, which the SDK does not say: a map
 * that got it in a phone without any network can only have read it from there.
 */
export function useDrawableTheme(
  packs: Pick<OfflineMapSync, 'subscribe' | 'getSnapshot' | 'cutOff' | 'drewWithoutSignal'>,
  wanted: MapThemeName,
  online: boolean,
): { mapTheme: MapThemeName; onStyleLoaded: () => void } {
  const { cellKey, ready } = useSyncExternalStore(packs.subscribe, packs.getSnapshot, packs.getSnapshot);
  const [shown, setShown] = useState<ThemeInCell | null>(null);
  const [failed, setFailed] = useState<MapThemeName[]>([]);
  const [alone, setAlone] = useState<{ theme: MapThemeName; cut: number } | null>(null);
  const mapTheme = drawableMapTheme({ wanted, online, cellKey, ready, shown, failed });

  /** The cut in which the map asked for its style, null if there was a network. */
  const askedInCut = useRef<number | null>(null);
  useEffect(() => {
    askedInCut.current = packs.cutOff();
  }, [packs, mapTheme]);

  const onStyleLoaded = useCallback(() => {
    setShown((before) => (before?.theme === mapTheme && before.cellKey === cellKey ? before : { theme: mapTheme, cellKey }));
    const cut = packs.cutOff();
    if (cut !== null && cut === askedInCut.current) setAlone({ theme: mapTheme, cut });
  }, [packs, mapTheme, cellKey]);

  // Only for a pack that was already here: without one, the style is left over from a map drawn with signal.
  const provenIn = alone?.theme === mapTheme && ready.some((p) => p.theme === mapTheme) ? alone.cut : null;
  useEffect(() => {
    if (provenIn !== null && provenIn === packs.cutOff()) packs.drewWithoutSignal(mapTheme, true);
  }, [packs, provenIn, mapTheme]);

  const waiting = !online && shown?.theme !== mapTheme && !failed.includes(mapTheme);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setFailed((before) => [...before, mapTheme]);
      packs.drewWithoutSignal(mapTheme, false);
    }, STYLE_LOADS_IN_MS);
    return () => clearTimeout(timer);
  }, [packs, waiting, mapTheme]);
  useEffect(() => {
    if (online) setFailed((before) => (before.length ? [] : before));
  }, [online]);

  return { mapTheme, onStyleLoaded };
}
