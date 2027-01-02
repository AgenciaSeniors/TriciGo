import type { Ride } from '@tricigo/types';
import type { PeriodStats } from '@/components/earnings/EarningsStatsCards';

/**
 * The driver earnings breakdown and trip metrics for the selected period.
 *
 * `netEarnings` is fare − commission + tip + promotion subsidy, the same as `tripNetEarnings`,
 * so the main figure, the bar chart, the goal card and the previous period
 * (the trend) add up the same way. `totalEarnings` (the fares),
 * `totalCommission` and `avgPerTrip` leave tips out: a tip is not part of
 * the fare and pays no commission. When a subsidy could not be read, `totalSubsidy` and
 * `netEarnings` are null: a total that is missing an amount is not a total.
 */
export function periodEarningsStats(
  trips: Array<Ride & { commission_amount?: number | null; promo_subsidy_cup?: number | null }>,
  commissionRate: number,
): PeriodStats {
  let totalEarnings = 0;
  let totalCommission = 0;
  let totalTips = 0;
  let totalSubsidy: number | null = 0;
  let completedCount = 0;
  let totalDurationSec = 0;

  for (const trip of trips) {
    const fare = trip.final_fare_cup ?? trip.estimated_fare_cup ?? 0;
    totalEarnings += fare;
    const serverCommission = trip.commission_amount;
    totalCommission += serverCommission != null
      ? serverCommission
      : Math.round(fare * commissionRate);
    totalTips += trip.tip_amount ?? 0;
    totalSubsidy = totalSubsidy === null || trip.promo_subsidy_cup === null ? null : totalSubsidy + (trip.promo_subsidy_cup ?? 0);
    completedCount++;
    totalDurationSec += trip.actual_duration_s ?? trip.estimated_duration_s ?? 0;
  }

  const avgPerTrip = completedCount > 0 ? Math.round(totalEarnings / completedCount) : 0;
  const netEarnings = totalSubsidy === null ? null : totalEarnings - totalCommission + totalTips + totalSubsidy;
  const totalHours = totalDurationSec / 3600;
  const ridesPerHour = totalHours > 0 ? completedCount / totalHours : 0;

  return {
    totalEarnings,
    totalCommission,
    totalTips,
    totalSubsidy,
    netEarnings,
    completedCount,
    avgPerTrip,
    totalHours,
    ridesPerHour,
  };
}
