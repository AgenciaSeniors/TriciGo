/**
 * The vehicle a rider asked for, as support reads it: "Triciclo", "Moto", "Envío · Moto".
 * Support needs it before anything else on a waiting ride: it decides which drivers to call.
 * A type nobody named reads "Otro", never its slug.
 */
import { SERVICE_TYPE_LABEL, labelFor } from './labels';

type TFunction = (key: string, options?: { defaultValue?: string }) => string;

export function rideTypeLabel(t: TFunction, serviceType: string | null | undefined, rideMode?: string | null): string {
  const name = labelFor(t, SERVICE_TYPE_LABEL, serviceType);
  // A shipment is stored with the vehicle's slug: ride_mode is the only way to tell it apart.
  return rideMode === 'cargo' ? `${t('rides.mode_cargo', { defaultValue: 'Envío' })} · ${name}` : name;
}
