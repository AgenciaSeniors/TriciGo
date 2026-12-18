// ============================================================
// TriciGo — vehicle images registered on the rider's Mapbox map
//
// RideMapView mounts these once at the map root (<MapboxGL.Images>), and
// every SymbolLayer refers to them by name: the driver marker, the nearby
// vehicles and the Moto Deportiva search marker. A layer that names an
// image missing from here draws nothing, with no error.
// ============================================================

import { driverMarkerLook } from '@tricigo/utils';

/** The soft orange glow under the Moto Deportiva (TG-66). Drawn as its own
 *  layer below the street labels, with the moto's icon size: the PNG is
 *  measured against the moto marker (scripts/generate-moto-deportiva-glow.js). */
export const MOTO_DEPORTIVA_GLOW_IMAGE = 'marker-glow-moto_deportiva';

/** Top-down markers by name. BUG-218: "auto" is the Cuban classic
 *  almendrón, NOT a modern sedan. */
export const MAP_MARKER_IMAGES: Record<string, number> = {
  'marker-triciclo': require('../../assets/vehicles/markers/triciclo.png'),
  'marker-moto': require('../../assets/vehicles/markers/moto.png'),
  'marker-auto': require('../../assets/vehicles/markers/auto_clasico.png'),
  'marker-confort': require('../../assets/vehicles/markers/confort.png'),
  'marker-mensajeria': require('../../assets/vehicles/markers/mensajeria.png'),
  'marker-bicicleta': require('../../assets/vehicles/markers/bicicleta.png'),
  [MOTO_DEPORTIVA_GLOW_IMAGE]: require('../../assets/vehicles/markers/moto_deportiva_glow.png'),
};

/** Image name of a driver marker type's vehicle. */
export function markerVehicleImage(markerType: string | null | undefined): string {
  return `marker-${driverMarkerLook(markerType).vehicle}`;
}
