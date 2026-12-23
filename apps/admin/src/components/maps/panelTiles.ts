// ============================================================
// TriciGo Admin — where the ground of the panel's maps comes from
//
// The panel keeps react-leaflet, so it asks Mapbox for raster tiles of the
// same light and dark styles the web and the apps draw (decision D23,
// 2026-12-23), on the account TriciGo already has.
//
// The tiles are 512 px on purpose. Mapbox bills per tile, and one of 512
// covers what four of 256 do: it is what keeps the panel inside the free
// 200,000 requests a month.
// ============================================================

import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from '@tricigo/utils';

export type PanelMapTheme = 'light' | 'dark';

export const PANEL_TILE_SIZE = 512;
/** A 512 px tile of zoom z holds the area of a 256 px one of zoom z - 1. */
export const PANEL_ZOOM_OFFSET = -1;
/** Below 1 the offset would ask for zoom -1, which does not exist. */
export const PANEL_MIN_ZOOM = 1;

/**
 * Read when the map is drawn. `next build` writes the value in, so a build
 * without the variable has an empty token and the map says so.
 */
export function panelMapToken(): string {
  return (process.env.NEXT_PUBLIC_MAPBOX_TOKEN ?? '').trim();
}

/** Leaflet's address of the tiles, or null without a token. */
export function panelTileUrl(theme: PanelMapTheme, token: string): string | null {
  if (!token) return null;
  const style = (theme === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT).replace('mapbox://styles/', '');
  // `{r}` is `@2x` on a dense screen only: it costs the same request and
  // several times the data, and much of the team is on Cuban mobile data.
  return `https://api.mapbox.com/styles/v1/${style}/tiles/${PANEL_TILE_SIZE}/{z}/{x}/{y}{r}?access_token=${encodeURIComponent(token)}`;
}

/** Mapbox asks for these three links on every map that draws its tiles. */
export function panelAttribution(improveLabel: string): string {
  const link = (href: string, text: string) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
  return [
    `&copy;&nbsp;${link('https://www.mapbox.com/about/maps/', 'Mapbox')}`,
    `&copy;&nbsp;${link('https://www.openstreetmap.org/copyright', 'OpenStreetMap')}`,
    link('https://apps.mapbox.com/feedback/', improveLabel),
  ].join(' · ');
}
