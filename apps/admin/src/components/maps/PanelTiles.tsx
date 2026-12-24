'use client';

// ============================================================
// TriciGo Admin — the ground of every map of the panel
//
// Goes inside a react-leaflet <MapContainer>: Mapbox's tiles in the theme of
// the panel, its logo and its attribution. Without a token, or when Mapbox gives
// no tile at all (it rejects the token, the style is not there, the network
// blocks it), OpenStreetMap's tiles, which the panel had before. While a tile
// is missing on screen a notice says so: the map is never grey without a word.
//
// Imports `leaflet`, which touches `window`: load it through next/dynamic
// with ssr:false, or from a module that already is.
// ============================================================

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { TileLayer, useMap } from 'react-leaflet';
import { useTranslation } from '@tricigo/i18n';
import { useTheme } from '@/components/layout/ThemeProvider';
import { mapboxGround, OPENSTREETMAP_GROUND, panelMapToken, type PanelGround, type PanelMapTheme } from './panelTileConfig';
import './panelTiles.css';

/** A click on something that lies over the map is not a click on the map: the
 *  place picker would move its pin. Leaflet's own helper leaves React's
 *  handlers alone, which stopPropagation on the element would not. */
function keepClicks(element: HTMLElement | null) {
  if (element) L.DomEvent.disableClickPropagation(element);
}

function MapNotice({ children }: { children: ReactNode }) {
  return (
    <div
      ref={keepClicks}
      role="status"
      className="panel-map-notice rounded-lg border border-line bg-surface-elevated px-3 py-2 text-center text-sm text-ink shadow-sm"
    >
      {children}
    </div>
  );
}

/** Whether some of these tiles, of the zoom the map has, is on screen: Leaflet
 *  keeps two rows more around it, and nobody misses those. */
function onScreen(map: L.Map, tiles: Iterable<L.Coords>, size: number): boolean {
  const view = map.getPixelBounds();
  return [...tiles].some(({ x, y, z }) =>
    z === map.getZoom() && view.overlaps(L.bounds([x * size, y * size], [(x + 1) * size, (y + 1) * size])));
}

interface GroundProps {
  ground: PanelGround;
  /** Every tile it asked for failed. */
  onNothing?: () => void;
  /** The button, on a ground that never gave a tile. */
  onStartAgain?: () => void;
}

function Ground({ ground, onNothing, onStartAgain }: GroundProps) {
  const { t } = useTranslation('admin');
  const map = useMap();
  const [incomplete, setIncomplete] = useState(false);
  const layer = useRef<L.TileLayer | null>(null);
  const failed = useRef(new Map<HTMLElement, L.Coords>());
  const answered = useRef(false);
  const latest = useRef(onNothing);
  latest.current = onNothing;

  const { tileSize } = ground;
  const eventHandlers = useMemo<L.LeafletEventHandlerFnMap>(() => ({
    tileload: () => { answered.current = true; },
    tileerror: ({ tile, coords }) => { failed.current.set(tile, coords); },
    tileunload: ({ tile }) => { failed.current.delete(tile); },
    // `load` comes when every tile asked for has answered, well or badly.
    load: () => {
      if (latest.current && !answered.current && failed.current.size > 0) latest.current();
      else setIncomplete(onScreen(map, failed.current.values(), tileSize));
    },
  }), [map, tileSize]);
  // A move can bring a tile that failed into view, or take it out, without
  // asking for a new one.
  useEffect(() => {
    const onMoved = () => setIncomplete(onScreen(map, failed.current.values(), tileSize));
    map.on('moveend', onMoved);
    return () => { map.off('moveend', onMoved); };
  }, [map, tileSize]);

  const retry = () => {
    if (!answered.current && onStartAgain) {
      onStartAgain();
      return;
    }
    answered.current = false;
    setIncomplete(false);
    layer.current?.redraw();
  };

  return (
    <>
      <TileLayer
        ref={layer}
        {...ground}
        // The zooms a wheel crosses on its way are billed and never seen.
        updateWhenZooming={false}
        eventHandlers={eventHandlers}
      />
      {incomplete && (
        <MapNotice>
          <p className="panel-map-notice-text">{t('panel_map.incomplete')}</p>
          <button type="button" onClick={retry} className="mt-1 min-h-[44px] rounded px-4 font-semibold text-primary-700 underline dark:text-primary-400">
            {t('records.retry')}
          </button>
        </MapNotice>
      )}
    </>
  );
}

export default function PanelTiles() {
  const { t } = useTranslation('admin');
  const { theme } = useTheme();
  const map = useMap();
  const token = panelMapToken();
  // By theme: each has its own style, and one can be missing.
  const [without, setWithout] = useState<PanelMapTheme | null>(null);

  // Leaflet's own credit is optional, and on a phone it pushes the ones that
  // are not onto a third line.
  useEffect(() => { map.attributionControl?.setPrefix(false); }, [map]);

  if (!token || without === theme) {
    return <Ground key="openstreetmap" ground={OPENSTREETMAP_GROUND} onStartAgain={token ? () => setWithout(null) : undefined} />;
  }
  return (
    <>
      {/* A new key per theme: the other style's tiles leave with their layer. */}
      <Ground key={theme} ground={mapboxGround(theme, token, t('panel_map.improve'))} onNothing={() => setWithout(theme)} />
      <div className="leaflet-bottom leaflet-left">
        <a
          ref={keepClicks}
          className="leaflet-control panel-map-logo"
          href="https://www.mapbox.com/"
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t('panel_map.logo')}
        />
      </div>
    </>
  );
}
