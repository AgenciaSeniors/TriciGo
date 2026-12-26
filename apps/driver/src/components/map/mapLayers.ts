// ============================================================
// The layers of the driver's map, as data (TG-8).
//
// One description for the phone, the web preview and the review sheet in
// docs/qa/tg8-driver: the names are the Mapbox style spec's, and the phone takes them
// through `camelPaint`. Colours and sizes come from mapBrand (@tricigo/utils).
// ============================================================

import {
  MAP_PICKUP_SIZE,
  MAP_ROUTE,
  MAP_THEME,
  VEHICLE_ARTWORK_LENGTH,
  VEHICLE_MARKER_LENGTH,
  isMapVehicle,
  routeDashArray,
  vehicleIconSize,
  vehicleMarkerImage,
  vehicleMarkerRotationOffset,
  type GeoPoint,
  type MapThemeName,
  type MapVehicle,
  type RouteStroke,
  type VehicleMarkerImage,
} from '@tricigo/utils';
import type { DemandHotspot, NearbyVehicle } from '@tricigo/types';
import type { MeasuredRoute, RouteKind } from './routeGeometry';

export interface MapLayer {
  id: string;
  type: 'line' | 'circle' | 'symbol' | 'fill-extrusion';
  layout?: Record<string, unknown>;
  paint: Record<string, unknown>;
  filter?: unknown[];
  minzoom?: number;
  /** Right under the first layer of names (FIRST_NAMES_LAYER), over what was put there before. */
  underNames?: true;
}

const AT_ONCE = { duration: 0, delay: 0 };

// ── Route ────────────────────────────────────────────────────

/** On the road every line is as wide as the navigation's: the driver reads it at arm's length. */
const STROKE: Record<RouteKind, RouteStroke> = {
  approach: MAP_ROUTE.navigation,
  navigation: MAP_ROUTE.navigation,
  preview: MAP_ROUTE.preview,
  detail: MAP_ROUTE.active,
};

export type RouteSlot = 'a' | 'b';

/**
 * A line, from the bottom up, with the names of the streets over it: the driver reads the one
 * they are on. The way to the pickup is dashed over a solid casing. Solid and
 * dashed are two layers because a dash cannot be taken back from a layer on the phone, and what
 * is not shown keeps its place in the stack: a layer mounted later goes on top of the vehicle.
 */
export function routeLayers(theme: MapThemeName, kind: RouteKind | null, slot: RouteSlot, driven: number): MapLayer[] {
  const { center, casing } = MAP_THEME[theme].route;
  const stroke = STROKE[kind ?? 'navigation'];
  const dashed = kind === 'approach';
  const line = (name: string, color: string, width: number, shown: boolean, extra?: Partial<MapLayer>): MapLayer => ({
    id: `driver-route-${slot}-${name}`,
    type: 'line',
    underNames: true,
    layout: { 'line-join': 'round', 'line-cap': 'round', ...extra?.layout },
    paint: {
      'line-color': color,
      'line-width': width,
      // Opaque or nothing: at 0.75 the orange lost its contrast in the sun.
      'line-opacity': shown ? 1 : 0,
      'line-opacity-transition': AT_ONCE,
      'line-trim-offset': [0, shown ? driven : 0],
      ...extra?.paint,
    },
  });
  return [
    line('casing', casing, stroke.casing, kind !== null),
    line('solid', center, stroke.width, kind !== null && !dashed),
    line('dashed', center, stroke.width, dashed, {
      layout: { 'line-cap': 'butt' },
      paint: { 'line-dasharray': routeDashArray(MAP_ROUTE.approach) },
    }),
  ];
}

// ── Pickup and destination ───────────────────────────────────

/** A disc with a dot. Circles of the map: they cost nothing to move and always face the driver. */
export function pickupLayers(theme: MapThemeName): MapLayer[] {
  const { disc, dot, rim } = MAP_THEME[theme].pickup;
  return [
    {
      id: 'driver-pickup-disc',
      type: 'circle',
      paint: {
        // Mapbox draws the rim outside the radius.
        'circle-radius': MAP_PICKUP_SIZE.disc / 2 - MAP_PICKUP_SIZE.rim,
        'circle-color': disc,
        'circle-stroke-width': MAP_PICKUP_SIZE.rim,
        'circle-stroke-color': rim,
      },
    },
    { id: 'driver-pickup-dot', type: 'circle', paint: { 'circle-radius': MAP_PICKUP_SIZE.dot / 2, 'circle-color': dot } },
  ];
}

/** The pin image the map registers. Its box and the air under its tip: scripts/generate-map-dropoff-pin.js. */
export const DROPOFF_PIN = { image: 'map-dropoff', width: 44, height: 50, underTip: 3 };

export const DROPOFF_LAYER: MapLayer = {
  id: 'driver-dropoff',
  type: 'symbol',
  layout: {
    'icon-image': DROPOFF_PIN.image,
    'icon-anchor': 'bottom',
    'icon-offset': [0, DROPOFF_PIN.underTip],
    'icon-allow-overlap': true,
    'icon-ignore-placement': true,
  },
  paint: {},
};

// ── Vehicles ─────────────────────────────────────────────────

/** A cargo box has no front: it does not turn. */
const WITHOUT_FRONT = new Set<MapVehicle>(['mensajeria']);

export interface VehicleIcon {
  icon: VehicleMarkerImage;
  size: number;
  heading: number;
}

/** What a vehicle layer needs to draw a type, or null for one the map has no image of. */
export function vehicleIcon(type: string | null | undefined, length: number, heading: number): VehicleIcon | null {
  if (!isMapVehicle(type)) return null;
  return {
    icon: vehicleMarkerImage(type),
    size: vehicleIconSize(length, VEHICLE_ARTWORK_LENGTH[type]!),
    heading: WITHOUT_FRONT.has(type) ? 0 : (heading + vehicleMarkerRotationOffset(type) + 360) % 360,
  };
}

const vehicleLayer = (id: string, extra?: Partial<MapLayer>): MapLayer => ({
  id,
  type: 'symbol',
  layout: {
    'icon-image': ['get', 'icon'],
    'icon-size': ['get', 'size'],
    'icon-rotate': ['get', 'heading'],
    'icon-allow-overlap': true,
    // Without this, the street names around it blink as it goes by.
    'icon-ignore-placement': true,
    // It turns with the map and faces the driver: laid down on a map tilted 45° it lost
    // almost a third of its length.
    'icon-rotation-alignment': 'map',
    'icon-pitch-alignment': 'viewport',
  },
  paint: {},
  ...extra,
});

export const NEARBY_LAYER = vehicleLayer('driver-nearby');
export const OWN_VEHICLE_LAYER = vehicleLayer('driver-vehicle-icon', { filter: ['has', 'icon'] });

/** The driver, while the vehicle's type is not known. A car would be a guess. */
export function puckLayer(theme: MapThemeName): MapLayer {
  const { fill, ring } = MAP_THEME[theme].self;
  return {
    id: 'driver-vehicle-puck',
    type: 'circle',
    filter: ['!', ['has', 'icon']],
    paint: { 'circle-radius': 10, 'circle-color': fill, 'circle-stroke-width': 3, 'circle-stroke-color': ring },
  };
}

/** The halo reaches 12 points past the ends of the vehicle, and the wave never leaves it. */
const HALO = { rest: 24, start: VEHICLE_MARKER_LENGTH.trip / 2, end: 34 };

const haloLayer = (theme: MapThemeName, name: string, radius: number, share: number): MapLayer => ({
  id: `driver-halo-${name}`,
  type: 'circle',
  paint: {
    'circle-radius': radius,
    'circle-color': MAP_THEME[theme].halo.color,
    'circle-opacity': MAP_THEME[theme].halo.opacity * share,
    'circle-pitch-alignment': 'map',
  },
});

export const haloDiscLayer = (theme: MapThemeName) => haloLayer(theme, 'disc', HALO.end, 1);

/** The inner circle: `wave` goes from 0 to 1, null keeps it still ("reduce motion"). */
export function haloWaveLayer(theme: MapThemeName, wave: number | null): MapLayer {
  if (wave === null) return haloLayer(theme, 'wave', HALO.rest, 0.8);
  const radius = HALO.start + (HALO.end - HALO.start) * wave;
  // It comes in and goes out from nothing, so it does not jump back when it starts again.
  return haloLayer(theme, 'wave', radius, Math.min(1, wave / 0.25) * (1 - wave));
}

// ── Demand ───────────────────────────────────────────────────

const byIntensity = (low: number, high: number) => ['interpolate', ['linear'], ['get', 'intensity'], 0, low, 1, high];
const intensityOf = ({ intensity }: Pick<DemandHotspot, 'intensity'>) => Math.min(1, Math.max(0, intensity));

const DEMAND_RADIUS = { least: 24, most: 44 };
/** From the middle of a zone to its edge, in whole points. */
export const demandRadius = (zone: Pick<DemandHotspot, 'intensity'>) =>
  Math.round(DEMAND_RADIUS.least + (DEMAND_RADIUS.most - DEMAND_RADIUS.least) * intensityOf(zone));

/**
 * Where passengers are asking for rides. The more demand, the bigger and fuller the circle:
 * one colour, because green and yellow belong to states and the orange already says "go".
 */
export function demandLayers(theme: MapThemeName): MapLayer[] {
  const { color } = MAP_THEME[theme].halo;
  return [
    {
      id: 'driver-demand',
      type: 'circle',
      underNames: true,
      paint: {
        'circle-radius': byIntensity(DEMAND_RADIUS.least, DEMAND_RADIUS.most),
        'circle-color': color,
        'circle-opacity': theme === 'dark' ? byIntensity(0.14, 0.34) : byIntensity(0.1, 0.28),
        'circle-stroke-color': color,
        'circle-stroke-width': 1.5,
        'circle-stroke-opacity': 0.7,
        'circle-pitch-alignment': 'map',
      },
    },
  ];
}

// ── Buildings ────────────────────────────────────────────────

/**
 * A hint of relief under the route and the names, only close up. Low and faint: at 45° a tower of
 * 30 metres hid the 30 metres of street behind it, and the walls, which Mapbox shades, were the
 * darkest thing of the light map.
 */
export function buildingsLayer(theme: MapThemeName): MapLayer {
  return {
    id: 'driver-buildings',
    type: 'fill-extrusion',
    underNames: true,
    minzoom: 16,
    filter: ['==', ['get', 'extrude'], 'true'],
    paint: {
      'fill-extrusion-color': MAP_THEME[theme].base.building,
      'fill-extrusion-height': ['min', 8, ['get', 'height']],
      'fill-extrusion-base': ['min', 8, ['get', 'min_height']],
      'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 16, 0, 17, 0.35],
    },
  };
}

/** The first layer of names in both styles: what goes under it leaves the street names readable. */
export const FIRST_NAMES_LAYER = 'road-label-simple';

// ── Shapes ───────────────────────────────────────────────────

export const EMPTY_SHAPE = { type: 'FeatureCollection' as const, features: [] };

export const toPosition = (point: GeoPoint): [number, number] => [point.longitude, point.latitude];

export function pointShape(point: GeoPoint, properties: object = {}) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: toPosition(point) },
    properties: { ...properties },
  };
}

export function lineShape(route: MeasuredRoute) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates: route.points.map(toPosition) },
    properties: {},
  };
}

/** The driver's vehicle: a dot while its type is not known. */
export function ownVehicleShape(
  vehicle: { coordinate: GeoPoint; heading: number } | null,
  type: string | null | undefined,
) {
  if (!vehicle) return EMPTY_SHAPE;
  return pointShape(vehicle.coordinate, vehicleIcon(type, VEHICLE_MARKER_LENGTH.trip, vehicle.heading) ?? {});
}

/**
 * The other drivers in line. Who stops sends no heading: `lastHeading` keeps them as they were
 * instead of all facing north. A type this version does not know is drawn as a car, so the
 * driver still counts who is around.
 */
export function nearbyShape(vehicles: readonly NearbyVehicle[], lastHeading: Map<string, number>) {
  return {
    type: 'FeatureCollection' as const,
    features: vehicles.map((vehicle) => {
      const id = vehicle.driver_profile_id;
      if (vehicle.heading !== null) lastHeading.set(id, vehicle.heading);
      const type = isMapVehicle(vehicle.vehicle_type) ? vehicle.vehicle_type : 'auto';
      return pointShape(vehicle, vehicleIcon(type, VEHICLE_MARKER_LENGTH.nearby, lastHeading.get(id) ?? 0)!);
    }),
  };
}

export function demandShape(zones: readonly DemandHotspot[]) {
  return {
    type: 'FeatureCollection' as const,
    features: zones.map((zone) => pointShape({ latitude: zone.lat, longitude: zone.lng }, { intensity: intensityOf(zone) })),
  };
}
