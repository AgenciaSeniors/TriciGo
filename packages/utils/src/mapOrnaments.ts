// ============================================================
// TG-8: where the Mapbox logo and the attribution sit on our maps.
//
// Mapbox's terms: a map that uses a Mapbox style or Mapbox data shows the
// Mapbox logo and the text attribution ("© Mapbox © OpenStreetMap Improve this
// map", behind the "i" button). They may move to another corner but stay on the
// map, visible. No exemption for small maps. Every map takes its ornaments from
// here, and packages/utils/src/__tests__/mapAttributionGuard.test.ts fails on a
// map that hides them.
// ============================================================

/** Space between the map's edge (or the view above it) and the ornaments. */
export const MAP_ORNAMENT_MARGIN = 8;
/** Width of the Mapbox wordmark in the Maps SDK v11 (85 pt), rounded up: the "i" button goes to its right. */
export const MAPBOX_LOGO_WIDTH = 88;

export interface MapOrnamentPosition {
  bottom: number;
  left: number;
}

export interface NativeMapOrnaments {
  logoEnabled: true;
  attributionEnabled: true;
  logoPosition: MapOrnamentPosition;
  attributionPosition: MapOrnamentPosition;
}

/**
 * Props for an `@rnmapbox/maps` MapView: the logo and the "i" button on the
 * bottom-left corner, side by side, `bottom` points above the map's bottom edge.
 * Pass the height of what covers the map's bottom (a sheet, a banner, a button
 * row) so they sit just above it. Spread it: `<MapboxGL.MapView {...mapboxOrnaments(b)}>`.
 */
export function mapboxOrnaments(bottom = 0): NativeMapOrnaments {
  const covered = Number.isFinite(bottom) && bottom > 0 ? bottom : 0;
  const b = Math.round(covered + MAP_ORNAMENT_MARGIN);
  return {
    logoEnabled: true,
    attributionEnabled: true,
    logoPosition: { bottom: b, left: MAP_ORNAMENT_MARGIN },
    attributionPosition: { bottom: b, left: MAP_ORNAMENT_MARGIN + MAPBOX_LOGO_WIDTH },
  };
}

export type MapCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

/** What a mapbox-gl map can take: enough of its API, without importing mapbox-gl here. */
export interface WebMapForOrnaments {
  addControl(control: unknown, position?: MapCorner): unknown;
}
export interface WebMapboxForOrnaments {
  AttributionControl: new (options: { compact: boolean }) => unknown;
}

export interface WebMapOrnaments {
  /** Spread into the `new mapboxgl.Map({...})` options. */
  options: { attributionControl: false; logoPosition: MapCorner };
  /** Call once the map exists: adds the compact attribution in the logo's corner. */
  addTo(map: WebMapForOrnaments, gl: WebMapboxForOrnaments): void;
}

/**
 * The logo and the attribution of a mapbox-gl map, both in `corner`. The
 * default control always sits bottom-right; ours goes where the logo is, clear
 * of what the page draws over the map's bottom (a sheet, a confirm bar). It is
 * compact: the "i" button opens "© Mapbox © OpenStreetMap Improve this map".
 */
export function mapboxWebOrnaments(corner: MapCorner = 'top-left'): WebMapOrnaments {
  return {
    options: { attributionControl: false, logoPosition: corner },
    addTo(map, gl) {
      map.addControl(new gl.AttributionControl({ compact: true }), corner);
    },
  };
}
