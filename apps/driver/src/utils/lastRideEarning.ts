/**
 * What the driver earned on the ride he just closed, for the home's "+2.210 CUP" (TG-110 point 2).
 *
 * Only a figure the server stands behind: the charged fare (final_fare_cup) less the commission
 * complete_ride_and_pay snapshotted (commission_amount), plus the tip and what TriciGo paid for the
 * passenger's promotion (promo_subsidy_cup, TG-36): the same sum as tripNetEarnings, so the ride
 * never has two nets. Without the fare, the commission or, on a ride with a promotion, the subsidy,
 * the home shows nothing rather than an estimate or a smaller amount.
 */
interface ClosedRide {
  status?: string | null;
  final_fare_cup?: number | null;
  commission_amount?: number | null;
  tip_amount?: number | null;
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
  /** null: it could not be read. Missing: not asked yet, which only a ride with a promotion needs. */
  promo_subsidy_cup?: number | null;
}

const CHARGED = new Set(['completed', 'disputed']);

export function reliableRideNet(ride: ClosedRide | null | undefined): number | null {
  if (!ride || !CHARGED.has(ride.status ?? '')) return null;
  const fare = ride.final_fare_cup;
  const commission = ride.commission_amount;
  if (fare == null || commission == null) return null;
  // Beyond the shared-ride discount, complete_ride_and_pay pays a subsidy: withPromoSubsidy's rule.
  const promoted = (ride.discount_amount_cup ?? 0) > (ride.shared_ride_discount_cup ?? 0);
  const subsidy = ride.promo_subsidy_cup === undefined && !promoted ? 0 : ride.promo_subsidy_cup;
  if (subsidy == null) return null;
  return fare - commission + (ride.tip_amount ?? 0) + subsidy;
}

/**
 * The home's "+2.210 CUP" (TG-110 m3 B3). The figure stored when the summary closed is only the
 * answer until the day's earnings read, started after that close, comes back: that read has the
 * ride's row as the server has it now, with a tip left after the close. Then the row decides, and
 * a ride the read does not hold (closed before midnight, or no longer paid) shows nothing.
 * Never a ride of another profile.
 */
export function homeLastRideNet(
  last: { driverId: string; rideId: string; netCup: number | null; seq: number } | null,
  profileId: string | null | undefined,
  today: { driverId: string; since: number; nets: Record<string, number | null> } | null,
): number | null {
  if (!last || !profileId || last.driverId !== profileId) return null;
  if (today && today.driverId === profileId && today.since >= last.seq) {
    return Object.prototype.hasOwnProperty.call(today.nets, last.rideId) ? today.nets[last.rideId] ?? null : null;
  }
  return last.netCup;
}
