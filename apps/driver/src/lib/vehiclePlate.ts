import { NO_PLATE_TEXT, isPlaceholderPlate, isValidPlateNumber, vehicleCanHaveNoPlate } from '@tricigo/utils';
import type { VehicleType } from '@tricigo/types';

/** 00729: a moto or a triciclo can be registered without a plate ("Sin chapa"). */
export function canHaveNoPlate(type: VehicleType | null | undefined): boolean {
  return !!type && vehicleCanHaveNoPlate(type);
}

/**
 * Whether the plate can be saved: a real plate (the format, and not a filler
 * like P123456, which the server also refuses), or none on a moto or triciclo.
 */
export function isPlateAcceptable(plate: string, hasPlate: boolean, type: VehicleType | null | undefined): boolean {
  if (!hasPlate && canHaveNoPlate(type)) return true;
  const typed = plate.trim().toUpperCase();
  return isValidPlateNumber(typed) && !isPlaceholderPlate(typed);
}

/** What the vehicle row gets: the plate as typed, or "Sin chapa" without one. */
export function platePayload(
  plate: string,
  hasPlate: boolean,
  type: VehicleType | null | undefined,
): { plate_number: string; has_plate: boolean } {
  if (!hasPlate && canHaveNoPlate(type)) return { plate_number: NO_PLATE_TEXT, has_plate: false };
  return { plate_number: plate.trim().toUpperCase(), has_plate: true };
}

/** A vehicle read from the server, as the form shows it: no plate means an empty field and the box ticked. */
export function plateFormState(vehicle: { plate_number: string; has_plate?: boolean }): { plate: string; hasPlate: boolean } {
  return vehicle.has_plate === false
    ? { plate: '', hasPlate: false }
    : { plate: vehicle.plate_number, hasPlate: true };
}
