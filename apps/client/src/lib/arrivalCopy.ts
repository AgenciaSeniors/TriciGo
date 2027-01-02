import { rideCopyKey } from '@/lib/deliveryCopy';

/**
 * Copy for the arrival at the destination (TG-107).
 *
 * The driver can mark the arrival more than 500 m from the destination pin when the pin was
 * geocoded wrong (update_ride_status_v2 path B.4, 00537). The server then sets
 * rides.completed_far_from_pin. The rider used to read "Llegaste a tu destino" anyway, on the
 * in-progress map, more than 2 km away. With the mark the screen says what happened instead:
 * the driver marked the arrival, away from the destination the rider chose.
 */

export interface ArrivalRide {
  status?: string | null;
  completed_far_from_pin?: boolean | null;
}

/** The ride is at the destination, but the driver marked it away from the pin. */
export function arrivedFarFromPin(ride: ArrivalRide | null | undefined): boolean {
  return ride?.status === 'arrived_at_destination' && ride.completed_far_from_pin === true;
}

/** Title of the destination arrival (the screen's title and its banner). */
export function destinationArrivalTitleKey(isDelivery: boolean, farFromPin: boolean): string {
  return farFromPin ? 'ride.arrived_far_title' : rideCopyKey('ride.arrived_at_destination_title', isDelivery);
}

/** The line under that title, or null when the arrival needs none. */
export function destinationArrivalBodyKey(isDelivery: boolean, farFromPin: boolean): string | null {
  if (!farFromPin) return null;
  return isDelivery ? 'delivery_trip.arrived_far_body' : 'ride.arrived_far_body';
}
