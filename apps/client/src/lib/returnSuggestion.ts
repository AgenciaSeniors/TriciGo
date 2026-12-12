/**
 * TG-83: the place the home's "¿Volver a …?" card offers.
 *
 * The card used to offer the last ride's destination always. Standing at that
 * destination (the usual case right after the ride), it built a trip from here
 * to a few metres away: no price, and "No pudimos calcular la tarifa". Now:
 *
 * - away from the last destination, or with no position yet: that destination,
 *   as before;
 * - at the last destination: the way back to where that ride began;
 * - at both ends at once (a ride shorter than the minimum, or a bad record):
 *   nothing.
 *
 * "At" a place means closer than the shortest ride TriciGo prices
 * (isTooCloseToRide, 200 m): exactly the trips the booking sheet would refuse,
 * so the card never builds one of them.
 */

import { isTooCloseToRide } from './bookingCta';

export interface LatLng {
  latitude: number;
  longitude: number;
}

/** The fields of the last completed ride the card reads. */
export interface LastRidePlaces {
  pickup_address: string | null;
  pickup_location: LatLng | null;
  dropoff_address: string | null;
  dropoff_location: LatLng | null;
  dropoff_notes?: string | null;
}

export interface ReturnTarget {
  /** 'destination': the last ride's drop-off; 'origin': where it began. */
  kind: 'destination' | 'origin';
  address: string;
  location: LatLng;
  /** Notes to carry into the new draft. The last ride's pickup notes are not
   *  carried to its origin: they told a driver where to wait, not where to stop. */
  notes: string | null;
}

/** A usable place: a name and a real point. A row without its coordinates
 *  comes back as 0,0 (transformRideCoordinates), which is no place at all. */
function placeOf(address: string | null | undefined, location: LatLng | null | undefined): { address: string; location: LatLng } | null {
  const name = address?.trim();
  if (!name || !location) return null;
  const { latitude, longitude } = location;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (latitude === 0 && longitude === 0) return null;
  return { address: name, location: { latitude, longitude } };
}

export function lastRideReturnTarget(ride: LastRidePlaces | null | undefined, here: LatLng | null | undefined): ReturnTarget | null {
  if (!ride) return null;
  const destination = placeOf(ride.dropoff_address, ride.dropoff_location);
  if (!destination) return null;

  const atDestination = here ? isTooCloseToRide(here, destination.location) : false;
  if (!atDestination) {
    return { kind: 'destination', ...destination, notes: ride.dropoff_notes ?? null };
  }

  const origin = placeOf(ride.pickup_address, ride.pickup_location);
  if (!origin || isTooCloseToRide(here, origin.location)) return null;
  return { kind: 'origin', ...origin, notes: null };
}
