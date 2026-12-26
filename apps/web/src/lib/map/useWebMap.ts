// ============================================================
// One map of the web, from its container to its first style (TG-8).
//
// The four maps share this: the theme and the language of the page, the zoom
// buttons, the credit, the name for a screen reader, and what happens when it
// does not come. Each map adds its own pins and layers once `map` is there.
// ============================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import type { MapThemeName } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import type { MapLoadState } from '@/components/MapStatus';
import { HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { createWebMap } from '../createWebMap';
import { followPageAppearance, pageMapStyle, pageMapTheme, type MapAppearance } from '../mapAppearance';
import { nameMap } from './labels';

/** After this long without a style, the page says so and offers to try again. */
const SLOW_MS = 10_000;

export interface WebMapOptions {
  /** What this map shows, for a screen reader. */
  name: string;
  /** False while the map has nothing to show: it is not created. */
  enabled?: boolean;
  /** Where it opens. Read once, when it is created. */
  camera: () => Pick<mapboxgl.MapOptions, 'center' | 'zoom' | 'maxBounds'>;
  /**
   * True while the map is a box in a page that scrolls: one finger moves the page
   * and two move the map, and the wheel needs Ctrl. A map without it, when it
   * fills the screen, never says so.
   */
  sharesScroll?: boolean;
  /** The sources the map adds itself; they come back with a new theme. */
  ownSources?: string[];
  /** Right after it is created: its controls and what it listens to. */
  onCreate?: (map: mapboxgl.Map) => void;
  /** Its first style is there: the time to add its sources and layers. */
  onOpen?: (map: mapboxgl.Map, theme: MapThemeName) => void;
  /** The style of another theme is there, with `ownSources` back on it. */
  onTheme?: (map: mapboxgl.Map, theme: MapThemeName) => void;
  /** The browser cannot draw a map. */
  onUnavailable?: () => void;
}

export interface WebMap {
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** The browser can draw it: worth asking for what goes on it, before its style is there. */
  created: boolean;
  /** Null until the first style is there: sources, layers and pins can go on it. */
  map: mapboxgl.Map | null;
  /** Goes up with the style of each new theme. */
  styleVersion: number;
  state: MapLoadState;
  /** The browser cannot draw a map. */
  unavailable: boolean;
  retry: () => void;
  /** See MapAppearance: nothing is lost while a style downloads. */
  setSourceData: MapAppearance['setSourceData'];
  isChanging: () => boolean;
}

export function useWebMap(options: WebMapOptions): WebMap {
  const { name, enabled = true, sharesScroll = false } = options;
  const { t, i18n } = useTranslation('web');
  const containerRef = useRef<HTMLDivElement>(null);
  const createdRef = useRef<mapboxgl.Map | null>(null);
  const appearanceRef = useRef<MapAppearance | null>(null);
  const latest = useRef(options);
  latest.current = options;
  const [created, setCreated] = useState(false);
  const [map, setMap] = useState<mapboxgl.Map | null>(null);
  const [state, setState] = useState<MapLoadState>('loading');
  const [unavailable, setUnavailable] = useState(false);
  const [styleVersion, setStyleVersion] = useState(0);
  const slowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const wait = useCallback(() => {
    setState('loading');
    clearTimeout(slowTimer.current);
    slowTimer.current = setTimeout(() => setState('slow'), SLOW_MS);
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!HAS_MAPBOX_TOKEN || !enabled || unavailable || !container) return;

    const hearsSizes = typeof ResizeObserver !== 'undefined';
    let close: (() => void) | undefined;
    const open = () => {
      const { camera, ownSources, onCreate } = latest.current;
      let opened = false;
      const made = createWebMap(
        // Its size is followed below: Mapbox only hears the window, and says that a
        // turned phone moved the map as a finger does (`originalEvent`).
        { container, style: pageMapStyle(), attributionControl: false, trackResize: !hearsSizes, cooperativeGestures: true, ...camera() },
        () => {
          clearTimeout(slowTimer.current);
          setUnavailable(true);
          latest.current.onUnavailable?.();
        },
        (error) => {
          console.error('[map]', error.message);
          // Without a style there is no map. A tile that fails leaves a hole and no more.
          if (!opened || appearanceRef.current?.isChanging()) {
            clearTimeout(slowTimer.current);
            setState('failed');
          }
        },
      );
      if (!made) return;
      const { map: next, stopWatching } = made;
      createdRef.current = next;
      setCreated(true);
      next.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
      // Mapbox and OpenStreetMap ask for it on every map. Folded, and over what covers the map (map.css).
      next.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
      onCreate?.(next);
      appearanceRef.current = followPageAppearance(next, {
        ownSources,
        onStyleChanged: (theme) => {
          latest.current.onTheme?.(next, theme);
          setStyleVersion((v) => v + 1);
        },
      });
      const onStyle = () => {
        clearTimeout(slowTimer.current);
        setState('ready');
        if (opened) return;
        opened = true;
        latest.current.onOpen?.(next, pageMapTheme());
        setMap(next);
      };
      next.on('style.load', onStyle);
      wait();
      close = () => {
        clearTimeout(slowTimer.current);
        stopWatching();
        next.off('style.load', onStyle);
        appearanceRef.current?.stop();
        appearanceRef.current = null;
        createdRef.current = null;
        setMap(null);
        setCreated(false);
        next.remove();
      };
    };

    // Mapbox computes a camera of NaN in a box without a size.
    const sizeNow = () => ({ width: container.clientWidth, height: container.clientHeight });
    const hasSize = () => container.clientWidth > 0 && container.clientHeight > 0;
    let size = sizeNow();
    if (hasSize() || !hearsSizes) open();
    if (!hearsSizes) return () => close?.();
    // The page gives the map more or less room (the address bar of the booking
    // comes and goes). A canvas that does not follow has its middle somewhere
    // else than the pin of the page: the point confirmed was not the one shown.
    const box = new ResizeObserver(() => {
      if (!hasSize()) return;
      const { width, height } = sizeNow();
      if (width === size.width && height === size.height) return;
      size = { width, height };
      if (createdRef.current) createdRef.current.resize();
      else open();
    });
    box.observe(container);
    return () => {
      box.disconnect();
      close?.();
    };
  }, [enabled, unavailable, wait]);

  // Mapbox names its parts in English, and only once.
  useEffect(() => {
    if (createdRef.current) nameMap(createdRef.current, name, t);
  }, [name, t, i18n.language, created, map]);

  // Made with it on, because Mapbox creates its notices only then.
  useEffect(() => {
    const made = createdRef.current;
    if (!made) return;
    made.setCooperativeGestures(sharesScroll);
    // Whether the browser scrolls the page with a finger that starts on the map.
    made.getCanvasContainer().classList.toggle('mapboxgl-scrollable-page', sharesScroll);
  }, [sharesScroll, created, map]);

  const retry = useCallback(() => {
    if (!appearanceRef.current) return;
    wait();
    appearanceRef.current.retry();
  }, [wait]);

  // The connection is back: the map comes by itself.
  const waiting = state === 'failed' || state === 'slow';
  useEffect(() => {
    if (!waiting) return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [waiting, retry]);

  const setSourceData = useCallback<MapAppearance['setSourceData']>((id, data) => {
    appearanceRef.current?.setSourceData(id, data);
  }, []);
  const isChanging = useCallback(() => appearanceRef.current?.isChanging() ?? true, []);

  return { containerRef, created, map, styleVersion, state, unavailable, retry, setSourceData, isChanging };
}
