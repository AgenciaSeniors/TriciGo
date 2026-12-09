/**
 * What the "Solicitar" button of the booking sheet does.
 *
 * QA R5-05: with both places chosen but no price (the route failed, or a point
 * is outside Cuba) the button used to say "Selecciona recogida y destino".
 * QA R5-11: a delivery could be requested with its form empty, which created a
 * real cargo ride with no recipient, no phone and no vehicle.
 */

import { deliveryFormProblems, type DeliveryFormProblem } from '@tricigo/utils';

export interface DeliveryDraftFields {
  packageDescription: string;
  recipientName: string;
  recipientPhone: string;
  estimatedWeightKg: string;
  packageLengthCm: string;
  packageWidthCm: string;
  packageHeightCm: string;
  deliveryVehicleType: string | null;
}

/** What is wrong with the delivery form, by the rules the web uses too
 *  (deliveryFormProblems, TG-9 point 6). */
export function deliveryDraftProblems(d: DeliveryDraftFields): DeliveryFormProblem[] {
  return deliveryFormProblems({
    description: d.packageDescription,
    recipientName: d.recipientName,
    recipientPhone: d.recipientPhone,
    weightKg: d.estimatedWeightKg,
    lengthCm: d.packageLengthCm,
    widthCm: d.packageWidthCm,
    heightCm: d.packageHeightCm,
  });
}

/** A delivery needs what is sent, who receives it, a phone that can be right
 *  and a vehicle; a weight or measure, if given, has to be a valid number. */
export function isDeliveryDraftComplete(d: DeliveryDraftFields): boolean {
  return deliveryDraftProblems(d).length === 0 && !!d.deliveryVehicleType;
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
