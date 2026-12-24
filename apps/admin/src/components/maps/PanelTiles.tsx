'use client';

// ============================================================
// TriciGo Admin — the ground of every map of the panel
//
// Goes inside a react-leaflet <MapContainer>: Mapbox's tiles in the theme of
// the panel, its logo and its attribution, and a notice when there is no
// ground to draw. Without a token, or without signal, the points stay on the
// map: they are what the team came for, and a trail still reads without
// streets. What the map never does is stay grey without a word.
//
// Imports `leaflet`, which touches `window`: load it through next/dynamic
// with ssr:false, or from a module that already is.
// ============================================================

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import L from 'leaflet';
import { TileLayer, useMap } from 'react-leaflet';
import { useTranslation } from '@tricigo/i18n';
import { useTheme } from '@/components/layout/ThemeProvider';
import { PANEL_MIN_ZOOM, PANEL_TILE_SIZE, PANEL_ZOOM_OFFSET, panelAttribution, panelMapToken, panelTileUrl } from './panelTileConfig';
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

export default function PanelTiles() {
  const { t } = useTranslation('admin');
  const { theme } = useTheme();
  const map = useMap();
  const url = panelTileUrl(theme, panelMapToken());
  const [incomplete, setIncomplete] = useState(false);
  const layer = useRef<L.TileLayer | null>(null);
  const failed = useRef(0);

  // Leaflet's own credit is optional, and on a phone it pushes the ones that
  // are not onto a third line.
  useEffect(() => { map.attributionControl?.setPrefix(false); }, [map]);

  const eventHandlers = useMemo<L.LeafletEventHandlerFnMap>(() => ({
    loading: () => { failed.current = 0; },
    tileerror: () => { failed.current += 1; },
    // `load` comes when every tile on screen has answered, well or badly.
    load: () => setIncomplete(failed.current > 0),
  }), []);
  const retry = useCallback(() => {
    setIncomplete(false);
    layer.current?.redraw();
  }, []);

  if (!url) {
    return (
      <MapNotice>
        <p className="panel-map-notice-text font-semibold">{t('panel_map.not_configured')}</p>
        <p className="panel-map-notice-text text-ink-muted">{t('panel_map.not_configured_hint')}</p>
      </MapNotice>
    );
  }
  return (
    <>
      {/* A new key per theme: the other style's tiles leave with their layer. */}
      <TileLayer
        key={theme}
        ref={layer}
        url={url}
        attribution={panelAttribution(t('panel_map.improve'))}
        tileSize={PANEL_TILE_SIZE}
        zoomOffset={PANEL_ZOOM_OFFSET}
        minZoom={PANEL_MIN_ZOOM}
        // The zooms a wheel crosses on its way are billed and never seen.
        updateWhenZooming={false}
        eventHandlers={eventHandlers}
      />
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
