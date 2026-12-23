// ============================================================
// Whether the map is on screen, and if not, why (TG-8).
//
// Mapbox says little about it: on Android nothing at all when a style cannot be loaded, and on
// iOS an error for every single tile that fails. So the driver used to see a spinner for ever,
// or a map that was thrown away and started again with each lost tile. Here it is time and the
// phone's own connection that decide.
// ============================================================

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useMapboxReady } from '@/hooks/useMapboxReady';
import { getDriverOnlineStatus, subscribeConnectivity } from '@/lib/connectivity';
import type { MapCoverState } from './MapCover';

/** Without internet a map that is not saved on the phone does not come. With it, a slow one can take this long. */
const PATIENCE_MS = { offline: 2000, online: 10_000 };
/** A style that failed is asked for again after this. */
const RETRY_MS = 10_000;

export interface MapLoad {
  /** The map can be mounted. */
  ready: boolean;
  /** Changes when the map has to start again from nothing. */
  attempt: number;
  /** What to show over the map, null once it is there. */
  cover: Exclude<MapCoverState, 'unavailable'> | null;
  retry: () => void;
  onStyleLoaded: () => void;
  onFullyDrawn: () => void;
  onError: (error: { tileId?: unknown; sourceId?: unknown } | null | undefined) => void;
}

interface Progress {
  of: string;
  styleLoaded: boolean;
  drawn: boolean;
  late: boolean;
  failed: boolean;
}

const start = (of: string): Progress => ({ of, styleLoaded: false, drawn: false, late: false, failed: false });

/**
 * `theme`: another one is another map. `coverMs`: how long to wait for a complete picture once
 * the style is there; then the map shows whatever it has.
 */
export function useMapLoad(theme: string, coverMs: number): MapLoad {
  const connected = useSyncExternalStore(subscribeConnectivity, getDriverOnlineStatus, getDriverOnlineStatus);
  const { ready, error, retry: prewarm } = useMapboxReady();
  const online = connected && error !== 'no_network';
  const [attempt, setAttempt] = useState(0);
  const map = `${theme}-${attempt}`;
  const [seen, setSeen] = useState(() => start(map));
  // What was seen of another map says nothing about this one.
  const { styleLoaded, drawn, late, failed } = seen.of === map ? seen : start(map);
  const see = useCallback(
    (what: Partial<Progress>) => setSeen((before) => ({ ...(before.of === map ? before : start(map)), ...what })),
    [map],
  );

  const retry = useCallback(() => {
    setAttempt((count) => count + 1);
    prewarm();
  }, [prewarm]);

  useEffect(() => {
    if (styleLoaded || late) return undefined;
    const timer = setTimeout(() => see({ late: true }), online ? PATIENCE_MS.online : PATIENCE_MS.offline);
    return () => clearTimeout(timer);
  }, [styleLoaded, late, online, see]);

  useEffect(() => {
    if (!styleLoaded || drawn) return undefined;
    const timer = setTimeout(() => see({ drawn: true }), coverMs);
    return () => clearTimeout(timer);
  }, [styleLoaded, drawn, coverMs, see]);

  useEffect(() => {
    if (!failed || styleLoaded || !online) return undefined;
    const timer = setTimeout(retry, RETRY_MS);
    return () => clearTimeout(timer);
  }, [failed, styleLoaded, online, retry]);

  // The signal is back and the map never came: it does not find out by itself.
  const wasConnected = useRef(connected);
  useEffect(() => {
    const back = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (back && !styleLoaded) retry();
  }, [connected, styleLoaded, retry]);

  let cover: MapLoad['cover'] = null;
  if (!drawn) cover = styleLoaded || !(late || failed) ? 'loading' : online ? 'failed' : 'offline';
  return {
    ready,
    attempt,
    cover,
    retry,
    onStyleLoaded: useCallback(() => see({ styleLoaded: true }), [see]),
    onFullyDrawn: useCallback(() => see({ styleLoaded: true, drawn: true }), [see]),
    onError: useCallback((error) => {
      // A tile, a font or an icon that did not come: the map lives without it.
      if (!error?.tileId && !error?.sourceId) see({ failed: true });
    }, [see]),
  };
}
