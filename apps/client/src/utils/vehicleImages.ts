// ============================================================
// TriciGo — Vehicle Image Mappings
// Maps ServiceTypeSlug → image assets for selection and markers
// ============================================================

import type { ImageSourcePropType } from 'react-native';
import type { ServiceTypeSlug } from '@tricigo/types';

/** Large images for service type selection UI (64×64) */
export const vehicleSelectionImages: Record<ServiceTypeSlug, ImageSourcePropType> = {
  triciclo_basico: require('../../assets/vehicles/selection/triciclo.png'),
  triciclo_premium: require('../../assets/vehicles/selection/triciclo.png'),
  triciclo_cargo: require('../../assets/vehicles/selection/triciclo.png'),
  moto_standard: require('../../assets/vehicles/selection/moto.png'),
  moto_deportiva: require('../../assets/vehicles/selection/moto_deportiva.png'),
  // TODO: dedicated selection-style almendrón asset still pending.
  // Using the marker image (top-down) in selection UI looked off — reverted
  // to selection/auto.png (modern sedan) until a proper side-view almendrón
  // is delivered. Map markers continue to use auto_clasico.png correctly.
  auto_standard: require('../../assets/vehicles/selection/auto.png'),
  auto_confort: require('../../assets/vehicles/selection/confort.png'),
  mensajeria: require('../../assets/vehicles/selection/mensajeria.png'),
  bicicleta_envio: require('../../assets/vehicles/selection/bicicleta.png'),
};

/** Small images for map markers */
// BUG-218: auto_standard now uses the almendrón (Cuban classic) marker so
// it visually distinguishes from the modern auto_confort marker.
export const vehicleMarkerImages: Record<ServiceTypeSlug, ImageSourcePropType> = {
  triciclo_basico: require('../../assets/vehicles/markers/triciclo.png'),
  triciclo_premium: require('../../assets/vehicles/markers/triciclo.png'),
  triciclo_cargo: require('../../assets/vehicles/markers/triciclo.png'),
  moto_standard: require('../../assets/vehicles/markers/moto.png'),
  moto_deportiva: require('../../assets/vehicles/markers/moto.png'),
  auto_standard: require('../../assets/vehicles/markers/auto_clasico.png'),
  auto_confort: require('../../assets/vehicles/markers/confort.png'),
  // mensajeria now has its own marker (kraft box, top-down) — no longer
  // falls back to moto.png. The box has no inherent "front" direction, so
  // map views must skip iconRotate-by-bearing for this slug.
  mensajeria: require('../../assets/vehicles/markers/mensajeria.png'),
  bicicleta_envio: require('../../assets/vehicles/markers/bicicleta.png'),
};
