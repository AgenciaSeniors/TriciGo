/**
 * What the "Solicitar" button of the booking sheet does.
 *
 * QA R5-05: with both places chosen but no price (the route failed, or a point
 * is outside Cuba) the button used to say "Selecciona recogida y destino".
 * QA R5-11: a delivery could be requested with its form empty, which created a
 * real cargo ride with no recipient, no phone and no vehicle.
 */

import { deliveryFormProblems, haversineDistance, RIDE_CONFIG, rideTooFarCause, type DeliveryFormProblem, type RideTooFarCause } from '@tricigo/utils';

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

interface LatLng {
  latitude: number;
  longitude: number;
}

/** The shortest ride TriciGo prices, in metres (straight line). */
export const MIN_RIDE_DISTANCE_M = RIDE_CONFIG.MIN_DISTANCE_M;

/**
 * TG-83: pickup and destination closer than the shortest ride TriciGo prices.
 *
 * The threshold is RIDE_CONFIG.MIN_DISTANCE_M (200 m), the rule requestEstimate
 * and confirmRide already apply in a straight line: below it the app refuses to
 * price or request the ride. The booking sheet uses this same function, so it
 * can say why there is no price instead of "No pudimos calcular la tarifa".
 * A point that is missing or not a number is not "too close": that is another
 * problem with its own message.
 */
export function isTooCloseToRide(a: LatLng | null | undefined, b: LatLng | null | undefined): boolean {
  if (!a || !b) return false;
  if (![a.latitude, a.longitude, b.latitude, b.longitude].every(Number.isFinite)) return false;
  return haversineDistance(a, b) < MIN_RIDE_DISTANCE_M;
}

/** TG-357: the longest ride TriciGo prices, in metres (straight line through its stops). */
export const MAX_RIDE_DISTANCE_M = RIDE_CONFIG.MAX_DISTANCE_M;

/**
 * TG-357: a trip longer than the longest ride TriciGo prices, and what makes it so: its pickup and
 * destination ('ends') or only its stops ('stops', TG-397). getLocalFareEstimate refuses such a
 * trip (RIDE_TOO_FAR) on the same straight line, so trying again cannot give a price: the sheet
 * says what to change instead of "Reintentar".
 */
export function tooFarToRide(
  pickup: LatLng | null | undefined,
  dropoff: LatLng | null | undefined,
  stops: readonly LatLng[] = [],
): RideTooFarCause | null {
  if (!pickup || !dropoff) return null;
  const points = [pickup, ...stops, dropoff];
  if (!points.every((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))) return null;
  return rideTooFarCause(points);
}

export type BookingCtaKind =
  | 'request'
  | 'calculating'
  | 'updating'
  | 'select_locations'
  | 'too_close'
  | 'too_far'
  | 'out_of_area'
  | 'no_room'
  | 'no_price'
  | 'service_unavailable'
  | 'choose_vehicle'
  | 'complete_delivery';

export interface BookingCtaState {
  kind: BookingCtaKind;
  disabled: boolean;
}

export function bookingCtaState(input: {
  hasPickup: boolean;
  hasDropoff: boolean;
  /** TG-83: isTooCloseToRide(pickup, dropoff). No price comes for such a trip. */
  tooClose?: boolean;
  /** TG-357: tooFarToRide(pickup, dropoff, stops). No price comes, and trying again cannot change that. */
  tooFar?: boolean;
  /** TG-106: a point outside Cuba. No price comes, and trying again cannot change that. */
  outOfArea?: boolean;
  /** TG-100: the chosen Moto Deportiva cannot be requested now. It stays chosen, and its last price is not offered. */
  serviceUnavailable?: boolean;
  /** TG-478: not everyone fits in the vehicle (defaultSelectionState `no_room`). A price does not change that. */
  noRoom?: boolean;
  hasEstimate: boolean;
  estimating: boolean;
  isDelivery: boolean;
  deliveryComplete: boolean;
  /** TG-106: a delivery without its vehicle has no price (the flat mensajería one is never shown). */
  deliveryVehicleChosen?: boolean;
}): BookingCtaState {
  if (!input.hasPickup || !input.hasDropoff) return { kind: 'select_locations', disabled: true };
  if (input.tooClose) return { kind: 'too_close', disabled: true };
  if (input.outOfArea) return { kind: 'out_of_area', disabled: true };
  // After outside Cuba: a point abroad is also far, and that is the reason to give.
  if (input.tooFar) return { kind: 'too_far', disabled: true };
  if (input.serviceUnavailable) return { kind: 'service_unavailable', disabled: true };
  if (input.noRoom) return { kind: 'no_room', disabled: true };
  if (input.isDelivery && input.deliveryVehicleChosen === false) return { kind: 'choose_vehicle', disabled: true };
  if (!input.hasEstimate) {
    // TG-106: a price that could not be calculated: the button tries again, the reason goes above it.
    return input.estimating ? { kind: 'calculating', disabled: true } : { kind: 'no_price', disabled: false };
  }
  // TG-106 (#1461's rule): a price on screen that is being priced again. The button stays off
  // (TG-79: no request at a price about to change), but it says "updating", not "Calculando"
  // next to a price already shown.
  if (input.estimating) return { kind: 'updating', disabled: true };
  if (input.isDelivery && !input.deliveryComplete) return { kind: 'complete_delivery', disabled: true };
  return { kind: 'request', disabled: false };
}
