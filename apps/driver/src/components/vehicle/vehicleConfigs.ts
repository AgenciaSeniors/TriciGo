import { midnightEmber } from '@tricigo/theme';
import type { VehicleType } from '@tricigo/types';

/** The vehicle types a driver picks in "Editar vehículo" and "Agregar vehículo". */
export interface VehicleConfig {
  vehicleType: VehicleType;
  label: string;
  defaultCapacity: number;
  maxCapacity: number;
  image: number;
  accent: string;
}

export const VEHICLE_CONFIGS: VehicleConfig[] = [
  {
    vehicleType: 'triciclo',
    label: 'Triciclo',
    defaultCapacity: 3,
    maxCapacity: 8,
    image: require('../../../assets/vehicles/selection/triciclo.png'),
    accent: midnightEmber.accent[500],
  },
  {
    vehicleType: 'moto',
    label: 'Moto',
    defaultCapacity: 1,
    maxCapacity: 1,
    image: require('../../../assets/vehicles/selection/moto.png'),
    accent: midnightEmber.state.info,
  },
  {
    vehicleType: 'auto',
    label: 'Auto',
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
];

/** The picture of a vehicle type, for the cards of "Mis vehículos". */
export function vehicleTypeImage(type: VehicleType): number | undefined {
  return VEHICLE_CONFIGS.find((c) => c.vehicleType === type)?.image;
}
