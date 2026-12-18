import type { ImageSourcePropType } from 'react-native';
import type { ServiceTypeSlug, VehicleType } from '@tricigo/types';

/** The vehicle an offer asks for: its picture, and its name for screen readers. */
export interface OfferVehicle {
  image: ImageSourcePropType;
  labelKey: string;
}

const TRICICLO: OfferVehicle = {
  image: require('../../assets/vehicles/selection/triciclo.png'),
  labelKey: 'home.offer_vehicle_triciclo',
};
const MOTO: OfferVehicle = {
  image: require('../../assets/vehicles/selection/moto.png'),
  labelKey: 'home.offer_vehicle_moto',
};

/**
 * Every service has its entry, so a new one (a bicycle, TG-4) does not compile until it brings
 * its own picture. The card used to fall back to an icon: the triciclo got a bicycle and the
 * moto a lightning bolt (TG-96).
 */
const OFFER_VEHICLES: Record<ServiceTypeSlug, OfferVehicle> = {
  triciclo_basico: TRICICLO,
  triciclo_premium: TRICICLO,
  triciclo_cargo: TRICICLO,
  moto_standard: MOTO,
  moto_deportiva: MOTO,
  auto_standard: {
    image: require('../../assets/vehicles/selection/auto.png'),
    labelKey: 'home.offer_vehicle_auto',
  },
  auto_confort: {
    image: require('../../assets/vehicles/selection/confort.png'),
    labelKey: 'home.offer_vehicle_confort',
  },
  mensajeria: {
    image: require('../../assets/vehicles/selection/mensajeria.png'),
    labelKey: 'home.offer_vehicle_mensajeria',
  },
  bicicleta_envio: {
    image: require('../../assets/vehicles/selection/bicicleta.png'),
    labelKey: 'home.offer_vehicle_bicicleta',
  },
};

/** Null for a service this version does not know: no picture is better than another vehicle's. */
export function offerVehicle(serviceType: string): OfferVehicle | null {
  return (OFFER_VEHICLES as Partial<Record<string, OfferVehicle>>)[serviceType] ?? null;
}

/** The selected work vehicle uses the same picture map as an incoming offer. */
export function workVehicle(type?: VehicleType): OfferVehicle | null {
  const serviceTypes: Record<VehicleType, ServiceTypeSlug> = {
    triciclo: 'triciclo_basico',
    moto: 'moto_standard',
    auto: 'auto_standard',
    confort: 'auto_confort',
    bicicleta: 'bicicleta_envio',
  };
  return type ? offerVehicle(serviceTypes[type]) : null;
}
