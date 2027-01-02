// ============================================================
// TriciGo — vehicle images registered on the rider's Mapbox map
//
// RideMapView mounts these once at the map root (<MapboxGL.Images>), and
// every SymbolLayer refers to them by name: the driver marker, the nearby
// vehicles and the Moto Deportiva search marker. A layer that names an
// image missing from here draws nothing, with no error.
//
// The vehicles are the ones in MAP_VEHICLES (@tricigo/utils), the list the
// driver's map shares: one missing here does not compile. The PNGs come from
// design/vehicle-markers (scripts/generate-vehicle-markers.mjs).
// ============================================================

import { driverMarkerLook, isMapVehicle, vehicleMarkerImage, type VehicleMarkerImage } from '@tricigo/utils';

/** The soft orange glow under the Moto Deportiva (TG-66). Drawn as its own
 *  layer below the street labels, with the moto's icon size: the PNG is
 *  measured against the moto marker (scripts/generate-moto-deportiva-glow.js). */
export const MOTO_DEPORTIVA_GLOW_IMAGE = 'marker-glow-moto_deportiva';

/** Top-down markers by name. BUG-218: "auto" is the Cuban classic
 *  almendrón, NOT a modern sedan. */
export const MAP_MARKER_IMAGES: Record<VehicleMarkerImage | typeof MOTO_DEPORTIVA_GLOW_IMAGE, number> = {
  'marker-triciclo': require('../../assets/vehicles/markers/triciclo.png'),
  'marker-moto': require('../../assets/vehicles/markers/moto.png'),
  'marker-auto': require('../../assets/vehicles/markers/auto_clasico.png'),
  'marker-confort': require('../../assets/vehicles/markers/confort.png'),
  'marker-mensajeria': require('../../assets/vehicles/markers/mensajeria.png'),
  'marker-bicicleta': require('../../assets/vehicles/markers/bicicleta.png'),
  [MOTO_DEPORTIVA_GLOW_IMAGE]: require('../../assets/vehicles/markers/moto_deportiva_glow.png'),
};

/** Image name of a driver marker type's vehicle. A type this version does not
 *  know (a vehicle added on the server later) is drawn as the almendrón, like a
 *  missing one: by its own name it would not be drawn at all. */
export function markerVehicleImage(markerType: string | null | undefined): VehicleMarkerImage {
  const { vehicle } = driverMarkerLook(markerType);
  return vehicleMarkerImage(isMapVehicle(vehicle) ? vehicle : 'auto');
}
