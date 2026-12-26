import type { Ride } from '@tricigo/types';

/**
 * The trip on screen, marked completed with what the server charged. A completion the app did not
 * make itself (support finished the ride from the panel, 00660, or an offline replay) is only seen
 * on the ride row. Without these fields TripCompleteView shows the estimate as the fare and, on a
 * ride the rider's wallet could not cover (charged as mixed), not the cash to collect. A field the
 * row does not have keeps the value on screen.
 *
 * TG-109: `commission_amount` is not a rides column. Only complete_ride_and_pay's answer has it (the
 * commission the server charged); the close shows it right away. A row read from rides has none, and
 * the close then waits for the one of the 'final' snapshot (useDriverFareMoney).
 */
type WithCommission = { commission_amount?: number | null };

export function withServerCompletion(
  local: Ride & WithCommission,
  row: (Partial<Ride> & WithCommission) | null | undefined,
): Ride & WithCommission {
  const commission = row?.commission_amount ?? local.commission_amount;
  return {
    ...local,
    status: 'completed',
    final_fare_cup: row?.final_fare_cup ?? local.final_fare_cup,
    payment_method: row?.payment_method ?? local.payment_method,
    cash_amount_cup: row?.cash_amount_cup ?? local.cash_amount_cup,
    wallet_amount_cup: row?.wallet_amount_cup ?? local.wallet_amount_cup,
    wait_time_charge_cup: row?.wait_time_charge_cup ?? local.wait_time_charge_cup,
    wait_time_minutes: row?.wait_time_minutes ?? local.wait_time_minutes,
    actual_distance_m: row?.actual_distance_m ?? local.actual_distance_m,
    actual_duration_s: row?.actual_duration_s ?? local.actual_duration_s,
    completed_at: row?.completed_at ?? local.completed_at,
    // The distance the rider was not charged for: TripCompleteView explains it to the driver.
    excess_distance_uncharged_m: row?.excess_distance_uncharged_m ?? local.excess_distance_uncharged_m,
    // TG-110 m2 B3: a tip the rider added after payment is on the row read back; the home's last
    // earning counts it. The local value stays only when the row does not carry the field (the
    // complete_ride_and_pay answer does not); an explicit null from the server means no tip.
    tip_amount: row && row.tip_amount !== undefined ? row.tip_amount : local.tip_amount,
    // Kept across later reads of the row, which never have it: the close and the home's "+2.210 CUP"
    // use it (TG-109, TG-110 B1). Without it the home shows nothing rather than an estimate.
    ...(commission != null ? { commission_amount: commission } : {}),
  };
}
