import { AppError, isUploadFailedError } from '@tricigo/api';
import { NO_PLATE_TEXT, getErrorMessage } from '@tricigo/utils';
import type { Vehicle, VehicleType } from '@tricigo/types';
import { isMissingUploadFileError } from './documentUploadError';

type Translate = (key: string, opts?: Record<string, unknown>) => string;

const TYPE_LABELS: Record<VehicleType, string> = {
  triciclo: 'Triciclo',
  moto: 'Moto',
  auto: 'Auto',
  confort: 'Confort',
  bicicleta: 'Bicicleta',
};

/** "Moto", "Triciclo"… in the driver's language (driver namespace). */
export function vehicleTypeLabel(type: VehicleType, t: Translate): string {
  return t(`vehicles.type_${type}`, { ns: 'driver', defaultValue: TYPE_LABELS[type] ?? type });
}

/** The plate, or "Sin chapa" for a moto or triciclo without one (00745) and every bicycle (TG-4). */
export function vehiclePlateLabel(vehicle: Pick<Vehicle, 'plate_number' | 'has_plate'>, t: Translate): string {
  return vehicle.has_plate === false
    ? t('vehicles.no_plate', { ns: 'driver', defaultValue: NO_PLATE_TEXT })
    : vehicle.plate_number;
}

/** "Moto · P481516": how the home and "Mis vehículos" name a vehicle. */
export function vehicleShortLabel(
  vehicle: Pick<Vehicle, 'type' | 'plate_number' | 'has_plate'>,
  t: Translate,
): string {
  return `${vehicleTypeLabel(vehicle.type, t)} · ${vehiclePlateLabel(vehicle, t)}`;
}

/**
 * What a vehicle action failing says: the server's reason (offline, a trip in
 * progress, not approved yet…), or that the feature is not there yet (00745 not
 * applied: the RPC does not exist).
 */
export function vehicleErrorText(err: unknown, t: Translate): string {
  if (err instanceof AppError && err.code === 'VEHICLES_UNAVAILABLE') {
    return t('vehicles.unavailable', { ns: 'driver', defaultValue: 'Esta función todavía no está disponible.' });
  }
  if (isMissingUploadFileError(err)) {
    return t('errors.upload_file_missing', { ns: 'driver' });
  }
  // TG-357: storage-upload did not take it; never the transport's own text.
  if (isUploadFailedError(err)) {
    return t('errors.upload_failed', { ns: 'common' });
  }
  return getErrorMessage(err);
}
