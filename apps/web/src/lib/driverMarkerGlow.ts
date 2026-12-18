// ============================================================
// TriciGo web — the driver marker on the tracking maps (TG-66)
//
// The driver is a DOM marker, which mapbox-gl always draws above the map
// canvas, labels included. The Moto Deportiva's orange glow has to sit
// UNDER the street names and the route, so it is a symbol layer of its own
// placed before the style's lowest label layer, fed the same position and
// heading as the DOM marker on every animation frame. `setData` goes through
// mapbox-gl's worker, so the glow can trail the moto by a frame; it is
// radial and soft, so that does not show.
//
// A failure here never breaks the tracking page: the glow is decoration,
// and the moto still shows without it.
// ============================================================

import type mapboxgl from 'mapbox-gl';
import type { SymbolLayerSpecification } from 'mapbox-gl';
import { driverMarkerLook, MAP_STYLE_FIRST_LABEL_LAYER_ID } from '@tricigo/utils';

const MARKER_DIR = '/images/vehicles/markers';

export const DRIVER_GLOW_SOURCE_ID = 'driver-glow';
export const DRIVER_GLOW_LAYER_ID = 'driver-glow';
export const DRIVER_GLOW_IMAGE_ID = 'driver-glow-moto_deportiva';
/** 2x PNG from scripts/generate-moto-deportiva-glow.js. */
export const DRIVER_GLOW_IMAGE_URL = `${MARKER_DIR}/moto_deportiva_glow@2x.png`;
export const DRIVER_GLOW_PIXEL_RATIO = 2;

/** CSS px of the moto marker canvas the glow PNG is measured against. */
const GLOW_REFERENCE_PX = 48;
/** CSS px of a moto in the mockup. The Moto Deportiva is 10% larger than it,
 *  44 px: about the circle of the other vehicles (45 px, with a 28 px image
 *  inside), which it does not have. */
const MOTO_DEPORTIVA_PX = 40;

/** The vehicle PNG a driver marker type draws. */
export function driverMarkerImageUrl(markerType: string): string {
  return `${MARKER_DIR}/${driverMarkerLook(markerType).vehicle}@2x.png`;
}

/** Side in CSS px of a glowing marker's vehicle image. */
export function glowingVehiclePx(markerType: string): number {
  return Math.round(MOTO_DEPORTIVA_PX * driverMarkerLook(markerType).scale);
}

/** The glow layer, and the layer it goes before (none when the style lacks
 *  it: mapbox-gl reports an unknown `beforeId` as an error and skips the
 *  layer). */
export function driverGlowLayer(
  markerType: string,
  styleHasLabelLayer: boolean,
): { layer: SymbolLayerSpecification; beforeId: string | undefined } {
  return {
    layer: {
      id: DRIVER_GLOW_LAYER_ID,
      type: 'symbol',
      source: DRIVER_GLOW_SOURCE_ID,
      layout: {
        'icon-image': DRIVER_GLOW_IMAGE_ID,
        'icon-size': glowingVehiclePx(markerType) / GLOW_REFERENCE_PX,
        'icon-rotate': ['get', 'heading'],
        'icon-rotation-alignment': 'map',
        'icon-pitch-alignment': 'map',
        // Never hidden by, and never hiding, a label in collision.
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    },
    beforeId: styleHasLabelLayer ? MAP_STYLE_FIRST_LABEL_LAYER_ID : undefined,
  };
}

/** The glow's position: the marker's, with its rotation as the heading. */
export function driverGlowFeature(lng: number, lat: number, heading: number): GeoJSON.Feature<GeoJSON.Point> {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: { heading },
  };
}

/** The parts of a mapbox-gl map the glow uses. */
export type GlowMap = Pick<
  mapboxgl.Map,
  'getSource' | 'addSource' | 'removeSource' | 'getLayer' | 'addLayer' | 'removeLayer' | 'hasImage' | 'addImage' | 'loadImage'
>;

type Warn = (message: string, detail?: unknown) => void;
const defaultWarn: Warn = (message, detail) => console.warn(`[TrackingMap] ${message}`, detail);

/**
 * Adds the glow source, then its layer once the PNG is loaded. Returns a
 * function that stops a load still in flight from adding the layer (call
 * it on unmount or when the marker type changes).
 */
export function addDriverGlow(map: GlowMap, markerType: string, warn: Warn = defaultWarn): () => void {
  let canceled = false;
  const cancel = () => { canceled = true; };
  try {
    if (!map.getSource(DRIVER_GLOW_SOURCE_ID)) {
      map.addSource(DRIVER_GLOW_SOURCE_ID, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    }
  } catch (error) {
    warn('Moto Deportiva glow source not added:', error);
    return cancel;
  }
  const addLayer = () => {
    if (canceled) return;
    try {
      if (map.getLayer(DRIVER_GLOW_LAYER_ID)) return;
      const { layer, beforeId } = driverGlowLayer(markerType, !!map.getLayer(MAP_STYLE_FIRST_LABEL_LAYER_ID));
      map.addLayer(layer, beforeId);
    } catch (error) {
      warn('Moto Deportiva glow layer not added:', error);
    }
  };
  if (map.hasImage(DRIVER_GLOW_IMAGE_ID)) {
    addLayer();
    return cancel;
  }
  map.loadImage(DRIVER_GLOW_IMAGE_URL, (error, image) => {
    if (canceled) return;
    if (error || !image) {
      warn('Moto Deportiva glow image failed to load:', error);
      return;
    }
    try {
      if (!map.hasImage(DRIVER_GLOW_IMAGE_ID)) map.addImage(DRIVER_GLOW_IMAGE_ID, image, { pixelRatio: DRIVER_GLOW_PIXEL_RATIO });
    } catch (addError) {
      warn('Moto Deportiva glow image not added:', addError);
      return;
    }
    addLayer();
  });
  return cancel;
}

/** Takes the glow off the map, if it is there. */
export function removeDriverGlow(map: GlowMap, warn: Warn = defaultWarn): void {
  try {
    if (map.getLayer(DRIVER_GLOW_LAYER_ID)) map.removeLayer(DRIVER_GLOW_LAYER_ID);
    if (map.getSource(DRIVER_GLOW_SOURCE_ID)) map.removeSource(DRIVER_GLOW_SOURCE_ID);
  } catch (error) {
    warn('Moto Deportiva glow not removed:', error);
  }
}

/** Moves the glow to the marker, or hides it with `null`. */
export function setDriverGlowPosition(
  map: Pick<mapboxgl.Map, 'getSource'>,
  position: { lng: number; lat: number; rotation: number } | null,
): void {
  const source = map.getSource(DRIVER_GLOW_SOURCE_ID) as mapboxgl.GeoJSONSource | undefined;
  source?.setData(position
    ? driverGlowFeature(position.lng, position.lat, position.rotation)
    : { type: 'FeatureCollection', features: [] });
}
