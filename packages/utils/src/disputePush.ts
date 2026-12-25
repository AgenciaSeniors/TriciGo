/**
 * Where the push about a dispute somebody opened over the person's ride goes.
 *
 * `_ride_dispute_opened` (00856) tells the other party with category `dispute_update` and
 * `data = { event: 'dispute_opened', dispute_id, ride_id, respondent: 'driver' | 'rider' }`. A
 * person's phones are not told apart by app (user_devices), so a driver who also has the rider app
 * gets it on both: only the app of the side that has to answer opens the ride, the other its home.
 */
export const DISPUTE_OPENED_EVENT = 'dispute_opened';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OpenedDispute {
  disputeId: string;
  rideId: string;
  /** The side of the ride the person was on. */
  respondent: 'driver' | 'rider';
}

/** The dispute the push is about; null for any other push, or one with an id that is not a uuid. */
export function openedDispute(data: unknown): OpenedDispute | null {
  if (!data || typeof data !== 'object') return null;
  const { event, dispute_id: disputeId, ride_id: rideId, respondent } = data as Record<string, unknown>;
  if (event !== DISPUTE_OPENED_EVENT) return null;
  if (typeof disputeId !== 'string' || !UUID.test(disputeId) || typeof rideId !== 'string' || !UUID.test(rideId)) return null;
  if (respondent !== 'driver' && respondent !== 'rider') return null;
  return { disputeId, rideId, respondent };
}

/** The driver app: the screen to answer. */
export function driverDisputeRoute(data: unknown): string | null {
  const dispute = openedDispute(data);
  if (!dispute) return null;
  return dispute.respondent === 'driver' ? `/trip/dispute-respond/${dispute.disputeId}` : '/(tabs)';
}

/** The rider app: the ride, which shows the dispute. The rider app has no screen to answer one. */
export function riderDisputeRoute(data: unknown): string | null {
  const dispute = openedDispute(data);
  if (!dispute) return null;
  return dispute.respondent === 'rider' ? `/ride/${dispute.rideId}` : '/(tabs)';
}
