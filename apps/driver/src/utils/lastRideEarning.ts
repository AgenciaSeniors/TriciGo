/**
 * What the driver earned on the ride he just closed, for the home's "+2.210 CUP" (TG-110 point 2).
 *
 * Only a figure the server stands behind: the charged fare (final_fare_cup) less the commission
 * complete_ride_and_pay snapshotted (commission_amount), plus the tip. Without either of the two,
 * the summary screen estimates the commission at the live rate; the home shows nothing rather than
 * an estimate.
 */
interface ClosedRide {
  status?: string | null;
  final_fare_cup?: number | null;
  commission_amount?: number | null;
  tip_amount?: number | null;
}

const CHARGED = new Set(['completed', 'disputed']);

export function reliableRideNet(ride: ClosedRide | null | undefined): number | null {
  if (!ride || !CHARGED.has(ride.status ?? '')) return null;
  const fare = ride.final_fare_cup;
  const commission = ride.commission_amount;
  if (fare == null || commission == null) return null;
  return fare - commission + (ride.tip_amount ?? 0);
}
