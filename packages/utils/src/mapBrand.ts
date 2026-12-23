// ============================================================
// TriciGo — the maps in the brand's colours (TG-8)
//
// Eduardo picked these on 2026-12-20 (decision D21): base A (neutral,
// night blue in dark), route 1 (Go Orange with a dark casing), pickup 1
// (black disc, white in dark), vehicles seen from above, and the part
// already driven is not drawn (T1). Every map reads its values here:
// rider and driver apps, web and panel. `mapStyles.ts` keeps the old
// palette only while the maps move over; it goes away with the last one.
//
// Nothing here is blue, green or yellow: the brand guide forbids them
// (packages/theme/src/brand.ts) and a coloured sea would compete with
// the route.
// ============================================================

import { MAP_STYLE_DARK, MAP_STYLE_LIGHT } from './mapStyles';

export type MapThemeName = 'light' | 'dark';

/**
 * The Mapbox style of a theme. Decision D22: both apps follow the phone's
 * theme and share the dark style, so the driver's map stops being
 * navigation-night. The offline packs ask here too: a pack in any other
 * style is a blank map without signal.
 */
export function mapStyleFor(theme: MapThemeName): string {
  return theme === 'dark' ? MAP_STYLE_DARK : MAP_STYLE_LIGHT;
}

export interface MapThemeTokens {
  /** The base map. Applied over Mapbox's light-v11 / dark-v11, see `mapBasePaint`. */
  base: {
    land: string;
    building: string;
    park: string;
    water: string;
    /** Residential streets. */
    street: string;
    /** Motorways, trunk, primary and secondary roads. */
    arterial: string;
    /** Thin edge that keeps a white street apart from the land. */
    roadEdge: string;
    /** Street, place and water names: 4.5:1 or more on every base colour. */
    label: string;
    /** City and town names, one step stronger than the rest. */
    labelStrong: string;
    /** Halo behind every name. */
    labelHalo: string;
  };
  /** Both strokes are opaque. At the old 0.75 the orange fell to 2.36:1. */
  route: { center: string; casing: string };
  pickup: { disc: string; dot: string; rim: string };
  /** The orange drop pin, the same one on every screen. */
  dropoff: { fill: string; glyph: string };
  /** The person holding the phone. Neutral, so it never reads as a vehicle. */
  self: { fill: string; ring: string };
  /** Pulse under the ride's vehicle. */
  halo: { color: string; opacity: number };
}

export const MAP_THEME: Record<MapThemeName, MapThemeTokens> = {
  light: {
    base: {
      land: '#F4F4F2',
      building: '#EAEAE7',
      park: '#E6E8E1',
      water: '#D5DADF',
      street: '#FFFFFF',
      arterial: '#FFFFFF',
      roadEdge: '#DCDCD8',
      label: '#525252',
      labelStrong: '#262626',
      labelHalo: '#F4F4F2',
    },
    route: { center: '#FF4D00', casing: '#7A2400' },
    pickup: { disc: '#111111', dot: '#FFFFFF', rim: '#FFFFFF' },
    dropoff: { fill: '#FF4D00', glyph: '#FFFFFF' },
    self: { fill: '#404040', ring: '#FFFFFF' },
    halo: { color: '#FF4D00', opacity: 0.16 },
  },
  dark: {
    base: {
      land: '#14141F',
      building: '#1B1B2A',
      park: '#181826',
      water: '#0B0B14',
      street: '#2A2A3D',
      arterial: '#34344A',
      roadEdge: '#0D0D1A',
      label: '#A3A3A3',
      labelStrong: '#E5E5E5',
      labelHalo: '#14141F',
    },
    route: { center: '#FF4D00', casing: '#421100' },
    pickup: { disc: '#FFFFFF', dot: '#111111', rim: '#111111' },
    dropoff: { fill: '#FF4D00', glyph: '#FFFFFF' },
    self: { fill: '#FFFFFF', ring: '#111111' },
    halo: { color: '#FF4D00', opacity: 0.22 },
  },
};

// ── Route geometry ───────────────────────────────────────────
export interface RouteStroke {
  /** Width of the orange stroke, in points. */
  width: number;
  /** Total width of the casing under it, in points. */
  casing: number;
  /** On/off lengths in points. The casing is never dashed. */
  dash?: readonly [number, number];
}

export const MAP_ROUTE: Record<'approach' | 'preview' | 'active' | 'navigation', RouteStroke> = {
  /** The driver on the way to the pickup. */
  approach: { width: 4, casing: 7, dash: [8, 6] },
  /** Booking, and the rest of the trip while the driver is on the way. */
  preview: { width: 5, casing: 8 },
  /** The ride itself. */
  active: { width: 6, casing: 9 },
  /** The driver's turn-by-turn, read at arm's length and in the sun. */
  navigation: { width: 7, casing: 10 },
};

/** Mapbox measures a dash in line widths, not in points. */
export function routeDashArray(stroke: RouteStroke): number[] | undefined {
  return stroke.dash?.map((length) => length / stroke.width);
}

// ── Marker sizes ─────────────────────────────────────────────
/** Pickup disc, in points. Same proportions as the approved example (13 / 3 / 4.5). */
export const MAP_PICKUP_SIZE = { disc: 39, rim: 4.5, dot: 13.5 } as const;

/**
 * Length on screen of a vehicle, in points, nose to tail. Measured on
 * 2026-12-23: the moto of a ride was drawn 13 × 20, and Eduardo asked for a
 * vehicle a person can recognise. The number is the size of the drawing, not
 * of the PNG around it.
 */
export const VEHICLE_MARKER_LENGTH = { trip: 44, nearby: 28 } as const;

/**
 * Length of the drawing inside each marker PNG at @1x, in points. Every vehicle
 * is drawn 48 long and its PNG has no empty margin, so this is also the height
 * of the file. It changes only together with the PNG:
 * scripts/generate-vehicle-markers.mjs exports them and checks these numbers.
 */
export const VEHICLE_ARTWORK_LENGTH: Record<string, number> = {
  triciclo: 48,
  moto: 48,
  auto: 48,
  auto_clasico: 48,
  confort: 48,
  bicicleta: 48,
  mensajeria: 48,
};

/**
 * `iconSize` that draws `artworkLength` (points of drawing inside the PNG at
 * @1x, without its empty margin) at `length` points on screen.
 */
export function vehicleIconSize(length: number, artworkLength: number): number {
  return artworkLength > 0 ? length / artworkLength : 1;
}

// ── Base map ─────────────────────────────────────────────────
export interface MapLayerPaint {
  /** Layer id in light-v11 and dark-v11 (both have the same 50 layers). */
  id: string;
  type: 'background' | 'fill' | 'line' | 'symbol';
  /** Paint properties with their style-spec names (`fill-color`). */
  paint: Record<string, unknown>;
}

const ARTERIAL_CLASSES = [
  'motorway', 'motorway_link', 'trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link',
];
const PATHS = ['path-trail', 'path-cycleway-piste', 'path', 'steps', 'pedestrian'];
const NAMES = [
  'road-label-simple',
  'waterway-label',
  'natural-line-label',
  'natural-point-label',
  'water-line-label',
  'water-point-label',
  'poi-label',
  'airport-label',
  'settlement-subdivision-label',
  'state-label',
  'country-label',
  'continent-label',
];
const PLACE_NAMES = ['settlement-minor-label', 'settlement-major-label'];

/**
 * The base colours as paint for layers the Mapbox styles already have. On
 * the web: `map.setPaintProperty(id, name, value)`. In the apps: the same
 * layer with `existing`, and `camelPaint(paint)` as its style. The styles
 * stay Mapbox's own, so the offline packs hold what the screen draws and no
 * Studio account is needed.
 */
export function mapBasePaint(theme: MapThemeName): MapLayerPaint[] {
  const { base } = MAP_THEME[theme];
  const road = ['match', ['get', 'class'], ARTERIAL_CLASSES, base.arterial, base.street];
  const fill = (id: string, color: string): MapLayerPaint => ({
    id, type: 'fill', paint: { 'fill-color': color },
  });
  const line = (id: string, color: unknown): MapLayerPaint => ({
    id, type: 'line', paint: { 'line-color': color },
  });
  const name = (id: string, color: string): MapLayerPaint => ({
    id, type: 'symbol', paint: { 'text-color': color, 'text-halo-color': base.labelHalo },
  });
  return [
    { id: 'land', type: 'background', paint: { 'background-color': base.land } },
    fill('national-park', base.park),
    fill('landuse', base.park),
    line('waterway', base.water),
    fill('water', base.water),
    fill('land-structure-polygon', base.land),
    line('land-structure-line', base.land),
    fill('building', base.building),
    line('tunnel-simple', road),
    ...PATHS.flatMap((path) => [line(`road-${path}`, base.street), line(`bridge-${path}`, base.street)]),
    line('road-simple', road),
    line('bridge-case-simple', base.roadEdge),
    line('bridge-simple', road),
    ...NAMES.map((id) => name(id, base.label)),
    ...PLACE_NAMES.map((id) => name(id, base.labelStrong)),
  ];
}

/** `{ 'fill-color': x }` → `{ fillColor: x }`, the names @rnmapbox/maps takes. */
export function camelPaint(paint: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(paint).map(([key, value]) => [
      key.replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase()),
      value,
    ]),
  );
}
