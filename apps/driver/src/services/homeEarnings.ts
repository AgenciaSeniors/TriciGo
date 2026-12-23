/**
 * What the home "Hoy" and "Ayer" cards show: the driver's paid trips completed
 * in a window, net of each trip's commission, with the tips and what the server paid for
 * a rider's discount (TG-109).
 */
import { attachDiscountCovers, getSupabaseClient } from '@tricigo/api';
import { PAID_TRIP_STATUSES } from '@/utils/tripHistoryStatus';
import { homeEarnings } from '@/utils/tripNetEarnings';

/**
 * The columns each paid trip needs: the fare, the tip, the commission the server
 * charged (its final snapshot, as in Ganancias), and the discount columns that say
 * whether the server covered a rider's discount (00481, 00560).
 */
const EARNINGS_COLUMNS =
  'id, final_fare_cup, estimated_fare_cup, tip_amount, completed_at, discount_amount_cup, shared_ride_discount_cup, promo_code_id, partner_discount_cup, ride_pricing_snapshots(snapshot_type, commission_amount)';

interface EarningsRow {
  id: string;
  final_fare_cup: number | null;
  estimated_fare_cup: number | null;
  tip_amount: number | null;
  completed_at: string | null;
  discount_amount_cup: number | null;
  shared_ride_discount_cup: number | null;
  promo_code_id: string | null;
  partner_discount_cup: number | null;
  commission_amount: number | null;
}

type EarningsQueryRow = Omit<EarningsRow, 'commission_amount'> & {
  ride_pricing_snapshots?: { snapshot_type: string; commission_amount: number | null }[] | null;
};

/**
 * The earnings of the paid trips completed from `sinceIso` (inclusive) to `untilIso`
 * (exclusive; open when null). Throws the query's error, and throws when the ledger
 * cannot be read for a trip with a covered discount (attachDiscountCovers logs it).
 */
export async function fetchHomeEarnings(
  driverProfileId: string,
  sinceIso: string,
  untilIso: string | null,
  commissionRate: number,
): Promise<{ amount: number; trips: number; gross: number }> {
  let query = getSupabaseClient()
    .from('rides')
    .select(EARNINGS_COLUMNS)
    .eq('driver_id', driverProfileId)
    // A disputed trip was paid when it completed (the refund, if any, comes out of
    // platform_revenue): it stays in the day's earnings.
    .in('status', [...PAID_TRIP_STATUSES])
    .gte('completed_at', sinceIso);
  if (untilIso) query = query.lt('completed_at', untilIso);
  const { data, error } = await query;
  if (error) throw error;
  // Match Ganancias: each trip's commission is the one of its final snapshot; the live rate
  // is only the fallback for a trip without one.
  const trips = ((data ?? []) as unknown as EarningsQueryRow[]).map(
    ({ ride_pricing_snapshots: snapshots, ...trip }): EarningsRow => ({
      ...trip,
      commission_amount: snapshots?.find((snapshot) => snapshot.snapshot_type === 'final')?.commission_amount ?? null,
    }),
  );
  const rows = await attachDiscountCovers(trips);
  // Without the cover the figure is short of what the server paid: throw, so the card keeps
  // the figure it had, as when the query itself fails.
  if (rows.some((row) => row.discount_cover_unknown)) throw new Error('discount cover unknown: the ledger could not be read');
  return homeEarnings(rows, commissionRate);
}
