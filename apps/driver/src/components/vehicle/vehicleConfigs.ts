import { midnightEmber } from '@tricigo/theme';
import type { VehicleType } from '@tricigo/types';

/** The vehicle types a driver picks in "Editar vehículo" and "Agregar vehículo". */
export interface VehicleConfig {
  vehicleType: VehicleType;
  /** The Spanish name, and the text when there is no labelKey. */
  label: string;
  /** driver key of the name in the app's language, with its namespace (Confort is the same in every language). */
  labelKey?: string;
  defaultCapacity: number;
  maxCapacity: number;
  image: number;
  accent: string;
}

export const VEHICLE_CONFIGS: VehicleConfig[] = [
  {
    vehicleType: 'triciclo',
    label: 'Triciclo',
    labelKey: 'driver:onboarding.triciclo',
    defaultCapacity: 3,
    maxCapacity: 8,
    image: require('../../../assets/vehicles/selection/triciclo.png'),
    accent: midnightEmber.accent[500],
  },
  {
    vehicleType: 'moto',
    label: 'Moto',
    labelKey: 'driver:onboarding.moto',
    defaultCapacity: 1,
    maxCapacity: 1,
    image: require('../../../assets/vehicles/selection/moto.png'),
    accent: midnightEmber.state.info,
  },
  {
    vehicleType: 'auto',
    label: 'Auto',
    labelKey: 'driver:onboarding.auto',
    defaultCapacity: 4,
    maxCapacity: 16,
    // Web.docx 2026-05-08: "auto es el almendrón cubano". Mirrors
    // onboarding/vehicle-info.tsx so the post-onboarding screens show the same
    // Auto image as the registration step.
    image: require('../../../assets/vehicles/selection/auto.png'),
    accent: midnightEmber.state.success,
  },
  {
    // 00263: 'confort' is a first-class vehicle_type; this selector mirrors the
    // onboarding screen so a driver can move an 'auto' to 'confort' (or back).
    vehicleType: 'confort',
    label: 'Confort',
    defaultCapacity: 4,
    maxCapacity: 16,
    image: require('../../../assets/vehicles/selection/confort.png'),
    accent: '#A855F7',
  },
  {
    // TG-4: only deliveries, up to 15 kg. A bicimoto is registered as a moto.
    vehicleType: 'bicicleta',
    label: 'Bicicleta',
    labelKey: 'driver:onboarding.bicicleta',
    defaultCapacity: 0,
    maxCapacity: 0,
    image: require('../../../assets/vehicles/selection/bicicleta.png'),
    accent: midnightEmber.accent[500],
  },
];

/**
 * The types a driver can pick: the bicycle only once the server takes it (00781), or when it is
 * already the vehicle being edited.
 */
export function vehicleChoices(bicycleSupported: boolean | null, savedType?: string | null): VehicleConfig[] {
  return VEHICLE_CONFIGS.filter(
    (c) => c.vehicleType !== 'bicicleta' || bicycleSupported === true || savedType === 'bicicleta',
  );
}

/** The picture of a vehicle type, for the cards of "Mis vehículos". */
export function vehicleTypeImage(type: VehicleType): number | undefined {
  return VEHICLE_CONFIGS.find((c) => c.vehicleType === type)?.image;
}
