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

/**
 * Height of the ornaments' row: the wordmark is 23 pt, the "i" button 24 pt (Maps SDK v11,
 * mapbox-gl 3: 21 and 24 px). Rounded up, so a strip computed from it is never too short.
 */
export const MAP_ORNAMENT_HEIGHT = 28;
/** The free height a map needs for the ornaments: one row and a margin on each side (44 pt). */
export const MAP_ORNAMENT_STRIP = MAP_ORNAMENT_HEIGHT + 2 * MAP_ORNAMENT_MARGIN;

/**
 * What covers a map, in its own coordinates, measured on screen: `top` is the height
 * covered from its top edge (a header, an address card), `bottom` the height covered
 * from its bottom edge (a sheet, a banner). `mapHeight` is the map's rendered height.
 */
export interface MapOrnamentCovers {
  mapHeight?: number | null;
  top?: number | null;
  bottom?: number | null;
}

/**
 * The one rule for where the logo and the "i" sit (their `bottom`, from the map's
 * bottom edge). The free strip is what the two covers leave. With 44 pt of it
 * (MAP_ORNAMENT_STRIP) they sit one margin above the bottom cover. With less (only
 * the keyboard open on a short phone should get here) they stay on the map, just
 * under the top cover, never at a negative coordinate. A cover that is not a number
 * counts as nothing; without the map's height only the bottom cover counts.
 */
export function placeMapOrnaments(c: MapOrnamentCovers): number {
  const num = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0);
  const bottom = num(c.bottom);
  const above = bottom + MAP_ORNAMENT_MARGIN;
  const h = c.mapHeight;
  if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) return above;
  const top = num(c.top);
  if (h - top - bottom >= MAP_ORNAMENT_STRIP) return above;
  const underTop = h - top - MAP_ORNAMENT_MARGIN - MAP_ORNAMENT_HEIGHT;
  return Math.max(0, Math.min(underTop, h - MAP_ORNAMENT_HEIGHT));
}

/** The "i" button's width, rounded up (24 in both SDKs). */
const ATTRIBUTION_BUTTON_WIDTH = 28;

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
 * bottom-left corner, side by side, placed by `placeMapOrnaments`. Pass what
 * covers the map (`{ mapHeight, top, bottom }`, measured on screen), or only the
 * height of what covers its bottom. Spread it: `<MapboxGL.MapView {...mapboxOrnaments(c)}>`.
 */
export function mapboxOrnaments(cover: number | MapOrnamentCovers = 0): NativeMapOrnaments {
  const b = placeMapOrnaments(typeof cover === 'number' ? { bottom: cover } : cover);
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

// ------------------------------------------------------------
// Geometry (TG-8 delivery 2). The rule on every map: the ornaments sit one
// margin above the highest thing drawn over the map's bottom, measured on
// screen, never derived from the camera's framing. Every number is measured up
// from the map's bottom edge unless said otherwise.
// ------------------------------------------------------------

function finite(n: unknown): n is number {
  return typeof n === 'number' && Number.isFinite(n);
}

/**
 * How much of a map's bottom is covered, from the top edges (in the map's own
 * coordinates, y down from its top) of what is drawn over it: a sheet, a panel,
 * a label above them. Pass `null`, `undefined` or `false` for what is not drawn.
 * Pass this to `mapboxOrnaments()`.
 */
export function coverFromTops(
  mapHeight: number | null | undefined,
  tops: ReadonlyArray<number | null | undefined | false>,
): number {
  if (!finite(mapHeight) || mapHeight <= 0) return 0;
  const shown = tops.filter(finite);
  if (shown.length === 0) return 0;
  const highest = Math.min(...shown);
  return Math.min(mapHeight, Math.max(0, mapHeight - highest));
}

/** A band measured up from the map's bottom (`bottom` < `top`), and across from its left edge. */
export interface MapStrip {
  bottom: number;
  top: number;
  left: number;
  right: number;
}

/** The band the logo and the "i" take for `mapboxOrnaments(cover)`. */
export function mapOrnamentsStrip(cover: number): MapStrip {
  const o = mapboxOrnaments(cover);
  return {
    bottom: o.logoPosition.bottom,
    top: o.logoPosition.bottom + MAP_ORNAMENT_HEIGHT,
    left: o.logoPosition.left,
    right: o.attributionPosition.left + ATTRIBUTION_BUTTON_WIDTH,
  };
}

/** Whether two bands share any point. */
export function stripsOverlap(a: MapStrip, b: MapStrip): boolean {
  return a.left < b.right && b.left < a.right && a.bottom < b.top && b.bottom < a.top;
}

/**
 * The lowest a control on the map's left edge may sit (its `bottom`) and stay
 * clear of the ornaments placed with `mapboxOrnaments(cover)`. The driver
 * home's recenter button uses it when it moves to the left (TG-110).
 */
export function aboveMapOrnaments(cover: number): number {
  return mapOrnamentsStrip(cover).top + MAP_ORNAMENT_MARGIN;
}

/**
 * A bottom-sheet snap point in points of the sheet's container, as
 * @gorhom/bottom-sheet reads it: '45%' is 45 % of the container, a number is
 * points. Anything else is 0.
 */
export function snapPointPx(snap: string | number, containerHeight: number): number {
  if (finite(snap)) return Math.max(0, snap);
  const m = typeof snap === 'string' ? /^\s*(\d+(?:\.\d+)?)\s*%\s*$/.exec(snap) : null;
  if (!m || !finite(containerHeight)) return 0;
  return (Number(m[1]) / 100) * Math.max(0, containerHeight);
}

/**
 * The driver home: the map is as tall as the window, but the sheet lives in the
 * tab screen, above the tab bar. What covers the map is the part under the tab
 * bar plus the sheet. While the screen is not measured, the tab bar is unknown
 * and only the sheet counts.
 */
export function homeMapOrnamentsCover(m: {
  mapHeight: number;
  containerHeight: number | null | undefined;
  sheetPx: number;
}): number {
  const sheet = finite(m.sheetPx) ? Math.max(0, m.sheetPx) : 0;
  const underTabBar = finite(m.containerHeight) && finite(m.mapHeight) ? Math.max(0, m.mapHeight - m.containerHeight) : 0;
  return underTabBar + sheet;
}

/** Where the driver home's sheet is: its top in the tab screen, as the sheet reports it, or a panel's height. */
export type HomeSheetPlace = { top: number } | { px: number };

/**
 * What covers the driver home map. On native the map is as tall as the window and the
 * tab screen (the sheet's container) starts at its top, so the sheet's top in the screen
 * is its top on the map. On the web the map fills its box, which is the screen. `top` is
 * what covers the map's top (the header, the high-demand notice), measured on screen.
 */
export function homeMapCovers(m: {
  web: boolean;
  windowHeight: number;
  screenHeight: number | null | undefined;
  mapBoxHeight: number | null | undefined;
  sheet: HomeSheetPlace;
  top: number | null | undefined;
}): Required<{ [K in keyof MapOrnamentCovers]: number }> {
  const top = finite(m.top) ? Math.max(0, m.top) : 0;
  const mapHeight = m.web ? (finite(m.mapBoxHeight) ? m.mapBoxHeight : finite(m.screenHeight) ? m.screenHeight : m.windowHeight) : m.windowHeight;
  if ('top' in m.sheet) {
    const t = finite(m.sheet.top) ? m.sheet.top : mapHeight;
    return { mapHeight, top, bottom: Math.max(0, mapHeight - t) };
  }
  const px = finite(m.sheet.px) ? Math.max(0, m.sheet.px) : 0;
  const underTabBar = !m.web && finite(m.screenHeight) ? Math.max(0, mapHeight - m.screenHeight) : 0;
  return { mapHeight, top, bottom: underTabBar + px };
}

/**
 * The highest a sheet may rest (its height in its container) and leave the ornaments'
 * strip free under what covers the map's top. A screen passes its tallest snap point
 * through it.
 */
export function sheetMaxForFreeStrip(m: { containerHeight: number | null | undefined; top: number | null | undefined; wanted: number }): number {
  if (!finite(m.containerHeight)) return m.wanted;
  const top = finite(m.top) ? Math.max(0, m.top) : 0;
  return Math.max(0, Math.min(m.wanted, m.containerHeight - top - MAP_ORNAMENT_STRIP));
}

/** The slice of mapbox-gl `createMapboxWebMap` needs, without importing mapbox-gl here. */
export interface WebMapboxConstructor<M> extends WebMapboxForOrnaments {
  Map: new (options: never) => M;
}

/**
 * The one way to build a mapbox-gl map (TG-8): it turns the default attribution
 * off, puts the logo in `corner` and adds the compact attribution in the same
 * corner, in one call, so the two cannot be separated. The caller's options
 * cannot move the logo or turn the attribution off.
 * packages/utils/src/__tests__/mapAttributionGuard.test.ts fails on any other
 * `new ….Map(` in the apps.
 */
export function createMapboxWebMap<M extends WebMapForOrnaments>(
  gl: WebMapboxConstructor<M>,
  options: object,
  corner: MapCorner,
): M {
  const ornaments = mapboxWebOrnaments(corner);
  const MapClass = gl.Map as unknown as new (options: object) => M;
  const map = new MapClass({ ...options, ...ornaments.options });
  ornaments.addTo(map, gl);
  // The logo and the "i" side by side: mapbox-gl stacks a corner's controls (clear: both),
  // which needs two rows of the map's free strip. One row is what placeMapOrnaments keeps.
  const el = (map as Partial<WebMapWithContainer>).getContainer?.()?.querySelector?.(`.mapboxgl-ctrl-${corner}`) as HTMLElement | null | undefined;
  if (el) {
    el.style.display = 'flex';
    el.style.flexDirection = 'row';
    el.style.alignItems = corner.startsWith('top') ? 'flex-start' : 'flex-end';
  }
  return map;
}

/** A mapbox-gl map's DOM container, for setWebMapOrnamentsInset. */
export interface WebMapWithContainer {
  getContainer(): HTMLElement | null;
}

/**
 * Lift a web map's corner (logo and attribution) clear of what the page draws
 * over that edge: a number is the px from the corner's own edge (bottom for the
 * bottom corners, top for the top ones); covers measured on screen go through
 * placeMapOrnaments (bottom corners). Call it again when that cover changes.
 */
export function setWebMapOrnamentsInset(map: WebMapWithContainer, corner: MapCorner, cover: number | MapOrnamentCovers): void {
  const container = map.getContainer?.();
  const el = container?.querySelector?.(`.mapboxgl-ctrl-${corner}`) as HTMLElement | null | undefined;
  if (!el) return;
  // Same rule as the native maps; mapbox-gl's controls keep their own margin, so ours goes.
  const px = typeof cover === 'number' ? cover : placeMapOrnaments(cover) - MAP_ORNAMENT_MARGIN;
  const value = `${finite(px) ? Math.max(0, Math.round(px)) : 0}px`;
  if (corner.startsWith('bottom')) el.style.bottom = value;
  else el.style.top = value;
}
