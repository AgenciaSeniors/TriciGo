// ============================================================
// The driver's map drawn with mapbox-gl (TG-8): the web preview of the app and the review
// sheet in docs/qa/tg8-driver. The phone uses NativeLayers. The layers are the same data.
// ============================================================

import { mapBasePaint, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import type { DemandHotspot, NearbyVehicle } from '@tricigo/types';
import type { CameraStop } from './mapCamera';
import {
  DROPOFF_LAYER,
  EMPTY_SHAPE,
  FIRST_NAMES_LAYER,
  NEARBY_LAYER,
  OWN_VEHICLE_LAYER,
  buildingsLayer,
  demandLayers,
  demandShape,
  haloDiscLayer,
  haloWaveLayer,
  lineShape,
  nearbyShape,
  ownVehicleShape,
  pickupLayers,
  pointShape,
  puckLayer,
  routeLayers,
  type MapLayer,
} from './mapLayers';
import { shareAlong, type MeasuredRoute } from './routeGeometry';

export interface DriverPicture {
  theme: MapThemeName;
  route: MeasuredRoute | null;
  drivenM: number;
  pickup: GeoPoint | null;
  dropoff: GeoPoint | null;
  vehicle: { coordinate: GeoPoint; heading: number } | null;
  vehicleType: string | null | undefined;
  nearby: readonly NearbyVehicle[];
  demand: readonly DemandHotspot[];
}

/** What there is of mapboxgl.Map here. */
export interface WebMapHandle {
  getLayer(id: string): unknown;
  addLayer(layer: object, beforeId?: string): unknown;
  setPaintProperty(id: string, name: string, value: unknown): unknown;
  getSource(id: string): { setData?: (data: object) => unknown } | undefined;
  addSource(id: string, source: object): unknown;
}

interface PictureSource {
  id: string;
  /** What it is drawn from: with the same, the map already has it. */
  from: readonly unknown[];
  data: () => object;
  layers: MapLayer[];
}

/** Sources with their layers, from the bottom up, in the order NativeLayers mounts them. */
function sourcesOf(picture: DriverPicture): PictureSource[] {
  const { theme, route, drivenM, pickup, dropoff, vehicle, vehicleType, nearby, demand } = picture;
  const place = (point: GeoPoint | null) => ({ from: [point], data: () => (point ? pointShape(point) : EMPTY_SHAPE) });
  return [
    { id: 'driver-demand', from: [demand], data: () => demandShape(demand), layers: demandLayers(theme) },
    {
      id: 'driver-route',
      from: [route],
      data: () => (route ? lineShape(route) : EMPTY_SHAPE),
      layers: routeLayers(theme, route?.kind ?? null, 'a', route ? shareAlong(route, drivenM) : 0),
    },
    { id: 'driver-pickup', ...place(pickup), layers: pickupLayers(theme) },
    { id: 'driver-dropoff', ...place(dropoff), layers: [DROPOFF_LAYER] },
    { id: 'driver-nearby', from: [nearby], data: () => nearbyShape(nearby, new Map()), layers: [NEARBY_LAYER] },
    {
      id: 'driver-vehicle',
      from: [vehicle, vehicleType],
      data: () => ownVehicleShape(vehicle, vehicleType),
      layers: [haloDiscLayer(theme), haloWaveLayer(theme, null), puckLayer(theme), OWN_VEHICLE_LAYER],
    },
  ];
}

/** What every source of a map was last drawn from. */
const drawn = new WeakMap<WebMapHandle, Map<string, readonly unknown[]>>();

/** Draws the picture on a map whose style is loaded. Call it again with the next one. */
export function drawDriverMap(map: WebMapHandle, picture: DriverPicture): void {
  const { theme } = picture;
  const paint = (id: string, properties: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(properties)) map.setPaintProperty(id, name, value);
  };
  const add = ({ underNames, ...layer }: MapLayer, source: object) => map.addLayer({ ...layer, ...source }, underNames && FIRST_NAMES_LAYER);
  const buildings = buildingsLayer(theme);
  if (!map.getLayer(buildings.id)) {
    for (const { id, paint: colours } of mapBasePaint(theme)) if (map.getLayer(id)) paint(id, colours);
    add(buildings, { source: 'composite', 'source-layer': 'building' });
  }
  const before = drawn.get(map) ?? new Map<string, readonly unknown[]>();
  drawn.set(map, before);
  for (const { id: source, from, data, layers } of sourcesOf(picture)) {
    const known = map.getSource(source);
    if (!known) map.addSource(source, { type: 'geojson', data: data(), lineMetrics: true });
    else if (from.some((part, i) => part !== before.get(source)?.[i])) known.setData?.(data());
    before.set(source, from);
    for (const layer of layers) {
      if (map.getLayer(layer.id)) paint(layer.id, layer.paint);
      else add(layer, { source });
    }
  }
}

/** The same order to the camera, in mapbox-gl's words. */
export function webCamera({ centerCoordinate, zoomLevel, pitch, heading, padding, animationMode, animationDuration }: CameraStop) {
  const known = { center: centerCoordinate, zoom: zoomLevel, pitch, bearing: heading, duration: animationDuration };
  return {
    ...Object.fromEntries(Object.entries(known).filter(([, value]) => value !== undefined)),
    ...(padding ? { padding: webPadding(padding) } : null),
    ...(animationMode === 'linearTo' ? { easing: (t: number) => t } : null),
  };
}

/** What a map of mapbox-gl shows, in the words of the other library. */
export function viewOnWeb(map: any): CameraStop {
  const { lng, lat } = map.getCenter();
  return { centerCoordinate: [lng, lat], zoomLevel: map.getZoom(), heading: map.getBearing(), pitch: map.getPitch() };
}

const webPadding = (padding: NonNullable<CameraStop['padding']>) => ({
  top: padding.paddingTop,
  right: padding.paddingRight,
  bottom: padding.paddingBottom,
  left: padding.paddingLeft,
});
