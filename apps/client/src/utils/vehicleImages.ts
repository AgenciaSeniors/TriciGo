// ============================================================
// TriciGo — Vehicle Image Mappings
// Maps ServiceTypeSlug → image assets for selection. The map's markers are
// in components/mapMarkerImages.ts.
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
