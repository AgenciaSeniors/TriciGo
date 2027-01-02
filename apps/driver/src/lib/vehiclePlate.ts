import { NO_PLATE_TEXT, isPlaceholderPlate, isValidPlateNumber, plateKey, vehicleCanHaveNoPlate } from '@tricigo/utils';
import type { VehicleType } from '@tricigo/types';

/** 00745: a moto or a triciclo can be registered without a plate ("Sin chapa"). */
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

/** The type and plate a vehicle has on the server, as "Editar vehículo" loaded it. */
export interface SavedPlate {
  type: VehicleType | string;
  plate: string;
  hasPlate: boolean;
}

/**
 * Whether the form keeps the saved plate as it is: the same type, a plate on
 * both sides, and the same plate (by its key). The server keeps such a plate
 * even when it is not one a new vehicle could get (an auto approved before
 * 00745 with the old form's example, P123456), so its other fields still save;
 * only a new plate, or a new type, is checked (tg_vehicles_client_guard).
 */
export function keepsSavedPlate(
  plate: string,
  hasPlate: boolean,
  type: VehicleType | null | undefined,
  saved: SavedPlate | null | undefined,
): boolean {
  return !!saved && saved.hasPlate && hasPlate && type === saved.type && plateKey(plate) === plateKey(saved.plate);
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
