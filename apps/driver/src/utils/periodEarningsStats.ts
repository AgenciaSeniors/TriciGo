import type { Ride } from '@tricigo/types';
import type { PeriodStats } from '@/components/earnings/EarningsStatsCards';

/**
 * The period figures of the driver earnings tab (main figure, per-hour,
 * commission card, trend), derived from the trips of the period.
 *
 * `netEarnings` is fare − commission + tip, the same as `tripNetEarnings`,
 * so the main figure, the bar chart, the goal card and the previous period
 * (the trend) add up the same way. `totalEarnings` (the fares),
 * `totalCommission` and `avgPerTrip` leave tips out: a tip is not part of
 * the fare and pays no commission.
 */
export function periodEarningsStats(
  trips: Array<Ride & { commission_amount?: number | null }>,
  commissionRate: number,
): PeriodStats {
  let totalEarnings = 0;
  let totalCommission = 0;
  let totalTips = 0;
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
    completedCount++;
    totalDurationSec += trip.actual_duration_s ?? trip.estimated_duration_s ?? 0;
  }

  const avgPerTrip = completedCount > 0 ? Math.round(totalEarnings / completedCount) : 0;
  const netEarnings = totalEarnings - totalCommission + totalTips;
  const totalHours = totalDurationSec / 3600;
  const ridesPerHour = totalHours > 0 ? completedCount / totalHours : 0;
  const earningsPerHour = totalHours > 0 ? Math.round(netEarnings / totalHours) : 0;

  return {
    totalEarnings,
    totalCommission,
    netEarnings,
    completedCount,
    avgPerTrip,
    totalHours,
    ridesPerHour,
    earningsPerHour,
  };
}
