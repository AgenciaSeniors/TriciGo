type EarningsTrip = {
  final_fare_cup?: number | null;
  estimated_fare_cup?: number | null;
  tip_amount?: number | null;
  commission_amount?: number | null;
  /** What TriciGo paid for the passenger's discount; null when it could not be read. */
  promo_subsidy_cup?: number | null;
};

/**
 * Net earnings for a single completed trip from the driver's perspective:
 *   fare - commission + tip + promotion subsidy
 *
 * Fare prefers the post-completion `final_fare_cup`; falls back to
 * `estimated_fare_cup` only for rides that never reached completion
 * (e.g. canceled rides accidentally in a list).
 *
 * Commission preference order (matches the receipt PDF — the canonical
 * driver-money source — at `packages/utils/src/receipt-template.ts`):
 *   1. `trip.commission_amount` — the value snapshotted into
 *      `ride_pricing_snapshots` by `complete_ride_and_pay` and joined
 *      onto the ride row by `getRideHistoryFiltered`. Using it keeps
 *      historical earnings frozen at the rate that was live when the
 *      ride completed — a future change to `platform_config.commission_rate`
 *      will NOT retroactively rewrite past income.
 *   2. `Math.round(fare * commissionRate)` — fallback for legacy rides
 *      that completed before the snapshot pipeline landed AND for
 *      pre-acceptance offer cards where the snapshot doesn't exist yet.
 *
 * Tip: 100% of `tip_amount` goes to the driver, so it adds to net.
 * Same contract as the driver receipt's `netCup` calc.
 *
 * Promotion subsidy: what TriciGo paid the driver for the passenger's discount
 * (complete_ride_and_pay), so the lists and the totals say what the trip's own
 * page and receipt say.
 * Null when it could not be read: the trip's net is then not known, and it is null too. A net
 * without it would be a smaller amount passed off as the real one.
 *
 * Replaces the previous hardcoded `× 0.85` (assumed 15% commission)
 * scattered across IncomingRideCard, TripCompleteView hero, the
 * earnings dashboard chart and the today/prev totals in
 * useEarningsData — all of which disagreed with each other when the
 * platform commission rate ≠ 15%.
 */
export function tripNetEarnings(
  trip: EarningsTrip,
  commissionRate: number,
): number | null {
  if (trip.promo_subsidy_cup === null) return null;
  const fare = trip.final_fare_cup ?? trip.estimated_fare_cup ?? 0;
  const serverCommission = trip.commission_amount;
  const commission =
    serverCommission != null
      ? serverCommission
      : Math.round(fare * commissionRate);
  const tip = trip.tip_amount ?? 0;
  return fare - commission + tip + (trip.promo_subsidy_cup ?? 0);
}

/**
 * What the home "Hoy" and "Ayer" cards show for a set of paid trips: the fares
 * net of each trip's snapshotted commission, plus the tips and subsidies. Use the same
 * per-trip rounding and legacy fallback as Ganancias through tripNetEarnings.
 * Rounding a net percentage of the total can differ by a peso or more.
 * `amount` is null when the net of some trip is not known.
 */
export function homeEarnings(
  rows: readonly EarningsTrip[],
  commissionRate: number,
): { amount: number | null; trips: number; gross: number } {
  let gross = 0;
  let amount: number | null = 0;
  for (const r of rows) {
    gross += r.final_fare_cup ?? 0;
    const net = tripNetEarnings(r, commissionRate);
    amount = amount === null || net === null ? null : amount + net;
  }
  return { amount, trips: rows.length, gross };
}
