/**
 * How a past trip shows up for the driver. A disputed trip was completed and
 * paid, and is under review: opening a dispute moves it from 'completed' to
 * 'disputed', and resolving the dispute moves it back. A refund comes out of
 * platform_revenue (process_dispute_refund), never out of the driver's wallet,
 * so the trip keeps its place in "Viajes" and its earnings while the dispute
 * is open.
 */
export type TripHistoryStatus = 'completed' | 'canceled' | 'disputed';

/** The statuses of a trip the driver was paid for. */
export const PAID_TRIP_STATUSES = ['completed', 'disputed'] as const;

export function tripHistoryStatus(status: string | null | undefined): TripHistoryStatus {
  if (status === 'completed' || status === 'disputed') return status;
  return 'canceled';
}

/**
 * Whether a trip shows "Ganaste": completed or disputed, and charged. Only
 * complete_ride_and_pay sets completed_at, in the same update as the charge.
 * valid_transitions still lets a ride go to 'disputed' from in_progress or
 * arrived_at_destination (no ride ever did), and resolving that dispute sets it
 * to 'completed' without charging: that ride has no completed_at and shows no
 * earnings. The earnings queries leave it out the same way, because they
 * filter on completed_at.
 */
export function isPaidTrip(trip: { status?: string | null; completed_at?: string | null }): boolean {
  return (trip.status === 'completed' || trip.status === 'disputed') && trip.completed_at != null;
}

/**
 * The statuses the "Viajes" list asks the server for. The filter chips only
 * know completed and canceled, and "Completado" is the default: a disputed trip
 * goes with the completed ones, as in the trip counter of the profile. Without
 * a status ("Todos"), the service default already includes disputed trips.
 */
export function tripHistoryQueryStatuses(
  status: readonly ('completed' | 'canceled')[] | undefined,
): TripHistoryStatus[] | undefined {
  if (!status) return undefined;
  return status.flatMap((s): TripHistoryStatus[] => (s === 'completed' ? ['completed', 'disputed'] : [s]));
}
