import type { ServiceTypeSlug } from '@tricigo/types';

// TG-478: how many people fit in each vehicle, for the booking of the app and of the web.

/**
 * Seats per vehicle, as the booking tells the rider ("Hasta 6 personas"). A triciclo with fewer
 * seats does not get the ride: dispatch compares the people with each vehicle (00861).
 */
export const SERVICE_SEATS = {
  moto_standard: 1,
  triciclo_basico: 6,
  auto_standard: 4,
  auto_confort: 4,
} as const satisfies Partial<Record<ServiceTypeSlug, number>>;

/** The most people any vehicle takes. */
export const MAX_SEATS = Math.max(...Object.values(SERVICE_SEATS));

/** Whether everyone fits in the vehicle. A service with no seat count (a delivery) always fits. */
export function fitsPassengers(slug: string | null | undefined, passengers: number): boolean {
  // Moto Deportiva is a moto: one seat.
  const seats = slug === 'moto_deportiva'
    ? SERVICE_SEATS.moto_standard
    : (SERVICE_SEATS as Partial<Record<string, number>>)[slug ?? ''];
  // Not a number: no count, or a key every object has ('toString').
  return typeof seats !== 'number' || seats >= Math.max(1, passengers || 1);
}

/**
 * Why the vehicle cannot be requested, or null when everyone fits: `any`, no
 * vehicle takes that many people (another vehicle does not help); otherwise the
 * vehicle whose seats fall short. A triciclo takes the maximum, so it only falls
 * short together with every other vehicle. The texts are `rider:ride.no_room_*`.
 */
export function noRoomReason(slug: string | null | undefined, passengers: number): 'any' | 'moto' | 'auto' | null {
  if (fitsPassengers(slug, passengers)) return null;
  if (passengers > MAX_SEATS) return 'any';
  return slug === 'moto_standard' || slug === 'moto_deportiva' ? 'moto' : 'auto';
}
