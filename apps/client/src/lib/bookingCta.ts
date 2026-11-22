/**
 * What the "Solicitar" button of the booking sheet does.
 *
 * QA R5-05: with both places chosen but no price (the route failed, or a point
 * is outside Cuba) the button used to say "Selecciona recogida y destino".
 * QA R5-11: a delivery could be requested with its form empty, which created a
 * real cargo ride with no recipient, no phone and no vehicle.
 */

export interface DeliveryDraftFields {
  packageDescription: string;
  recipientName: string;
  recipientPhone: string;
  deliveryVehicleType: string | null;
}

/** A delivery needs what is sent, who receives it, their phone and a vehicle. */
export function isDeliveryDraftComplete(d: DeliveryDraftFields): boolean {
  return (
    d.packageDescription.trim() !== '' &&
    d.recipientName.trim() !== '' &&
    d.recipientPhone.trim() !== '' &&
    !!d.deliveryVehicleType
  );
}

export type BookingCtaKind = 'request' | 'calculating' | 'select_locations' | 'no_price' | 'complete_delivery';

export interface BookingCtaState {
  kind: BookingCtaKind;
  disabled: boolean;
}

export function bookingCtaState(input: {
  hasPickup: boolean;
  hasDropoff: boolean;
  hasEstimate: boolean;
  estimating: boolean;
  isDelivery: boolean;
  deliveryComplete: boolean;
}): BookingCtaState {
  if (!input.hasPickup || !input.hasDropoff) return { kind: 'select_locations', disabled: true };
  if (input.estimating) return { kind: 'calculating', disabled: true };
  if (!input.hasEstimate) return { kind: 'no_price', disabled: true };
  if (input.isDelivery && !input.deliveryComplete) return { kind: 'complete_delivery', disabled: true };
  return { kind: 'request', disabled: false };
}
