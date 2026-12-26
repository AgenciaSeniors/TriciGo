// ============================================================
// TriciGo — vehicle images registered on the driver's Mapbox map
//
// RideMapView mounts these once at the map root (<MapboxGL.Images>), and its
// SymbolLayers refer to them by name: the driver's own marker and the other
// drivers nearby. A layer that names an image missing from here draws nothing,
// with no error.
//
// The vehicles are the ones in MAP_VEHICLES (@tricigo/utils), the list the
// rider's map shares: one missing here does not compile. The PNGs come from
// design/vehicle-markers (scripts/generate-vehicle-markers.mjs).
// ============================================================

import type { VehicleMarkerImage } from '@tricigo/utils';

/** Top-down markers by name. BUG-218: "auto" is the Cuban classic almendrón,
 *  NOT a modern sedan, which on the map looked the same as the confort. */
export const MAP_MARKER_IMAGES: Record<VehicleMarkerImage, number> = {
  'marker-triciclo': require('../../assets/vehicles/markers/triciclo.png'),
  'marker-moto': require('../../assets/vehicles/markers/moto.png'),
  'marker-auto': require('../../assets/vehicles/markers/auto_clasico.png'),
  'marker-confort': require('../../assets/vehicles/markers/confort.png'),
  'marker-mensajeria': require('../../assets/vehicles/markers/mensajeria.png'),
  'marker-bicicleta': require('../../assets/vehicles/markers/bicicleta.png'),
};
