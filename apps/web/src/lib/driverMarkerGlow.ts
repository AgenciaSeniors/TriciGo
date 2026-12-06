// ============================================================
// TriciGo web — the driver marker on the tracking maps (TG-66)
//
// The driver is a DOM marker, which mapbox-gl always draws above the map
// canvas, labels included. The Moto Deportiva's orange glow has to sit
// UNDER the street names and the route, so it is a symbol layer of its own
// placed before the style's lowest label layer, fed the same position and
// heading as the DOM marker on every animation frame.
// ============================================================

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
/** CSS px of a Moto Deportiva on the web map: the mockup's 40 px, 10% larger. */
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
 *  it: mapbox-gl throws on an unknown `beforeId`). */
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
