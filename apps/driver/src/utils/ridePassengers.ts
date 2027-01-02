import type { Ride } from '@tricigo/types';
import { isCargoRide } from '@tricigo/utils';

/** The most createRide takes. A larger number was written by hand: it says nothing. */
const MAX_PEOPLE = 8;

/**
 * TG-478: how many people the driver picks up, or null when there is nothing to
 * say: one person, or a delivery. A shared ride booked from an app that does not
 * send passenger_count still says how many seats the rider takes.
 */
export function ridePassengers(
  ride: Pick<Ride, 'passenger_count' | 'ride_mode' | 'service_type' | 'shared_ride' | 'shared_ride_seats_occupied'>,
): number | null {
  if (isCargoRide(ride)) return null;
  const people = Math.max(ride.passenger_count ?? 1, ride.shared_ride ? ride.shared_ride_seats_occupied ?? 1 : 1);
  return people > 1 && people <= MAX_PEOPLE ? people : null;
}
