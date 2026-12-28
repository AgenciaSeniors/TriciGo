/**
 * "Compartir viaje" (triciclo only): the discount the server gives, before the
 * ride exists (TG-106). The app and the web use this one (TG-36).
 *
 * The server computes it in tg_rides_validate_promo_discount (00559; the seats
 * since 00861, when a triciclo began to take 6 people and the discount did not):
 *   cap  = get_platform_config_numeric('shared_ride_seats', 4), rounded, 2 to 8
 *   occ  = least(greatest(coalesce(seats_occupied, 1), 1), cap - 1)
 *   free = greatest(cap - occ, 0)
 *   pct  = get_platform_config_numeric('shared_ride_discount_per_seat_pct', 7)
 *   discount = least(floor(base * free * pct / 100), base)
 * with `base` the fare without stops (the estimate snapshot, discountBaseCup).
 * The screen used to hard-code 7 % and 4 seats; the terms are read instead
 * (rideService.getShareRideTerms), and without them nothing is subtracted.
 */

export interface ShareRideTerms {
  /** shared_ride_discount_per_seat_pct */
  pctPerSeat: number;
  /** shared_ride_seats: the seats the discount counts, not the people a triciclo takes */
  capacity: number;
}

export interface ShareRideDiscount {
  discount: number;
  freeSeats: number;
  occupied: number;
}

/** The seats the rider can say they take: 1 … capacity − 1 (the server's clamp). */
export function maxSharedOccupied(terms: ShareRideTerms): number {
  return Math.max(1, terms.capacity - 1);
}

export function shareRideDiscount(input: { base: number; occupied: number; terms: ShareRideTerms }): ShareRideDiscount {
  const { base, terms } = input;
  const cap = terms.capacity;
  const occupied = Math.min(Math.max(input.occupied || 1, 1), cap - 1);
  const freeSeats = Math.max(cap - occupied, 0);
  const safeBase = Number.isFinite(base) && base > 0 ? base : 0;
  // The epsilon keeps a product that is an integer in decimal from flooring
  // one below it through binary rounding (the server's NUMERIC is exact).
  const raw = Math.floor((safeBase * freeSeats * terms.pctPerSeat) / 100 + 1e-9);
  return { discount: Math.max(0, Math.min(raw, safeBase)), freeSeats, occupied };
}
