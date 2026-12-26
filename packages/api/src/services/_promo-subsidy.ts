import { getSupabaseClient } from '../client';

/** Keys per request: a `promo_subsidy:<uuid>` key is 50 characters, so the URL stays short. */
const KEYS_PER_REQUEST = 50;
const KEY_PREFIX = 'promo_subsidy:';

interface DiscountedRide {
  id: string;
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
}

/**
 * TG-36: the trips with what TriciGo paid the driver for the passenger's discount, in CUP, the same
 * ledger rows rideService.getDriverPromoSubsidy reads for one trip. complete_ride_and_pay only pays
 * it for a discount beyond the shared-ride one, so the other trips get 0 without asking. `null`
 * means it could not be read: a list still shows its trips, and says that this amount is missing
 * instead of a net that leaves it out.
 */
export async function withPromoSubsidy<T extends DiscountedRide>(
  rides: readonly T[],
): Promise<(T & { promo_subsidy_cup: number | null })[]> {
  const asked = rides
    .filter((ride) => (ride.discount_amount_cup ?? 0) > (ride.shared_ride_discount_cup ?? 0))
    .map((ride) => ride.id);
  const paid = new Map<string, number>();
  const unread = new Set<string>();
  for (let from = 0; from < asked.length; from += KEYS_PER_REQUEST) {
    const ids = asked.slice(from, from + KEYS_PER_REQUEST);
    try {
      const { data, error } = await getSupabaseClient()
        .from('ledger_transactions')
        .select('idempotency_key, ledger_entries(amount)')
        .in('idempotency_key', ids.map((id) => `${KEY_PREFIX}${id}`))
        .eq('status', 'posted');
      if (error) throw error;
      for (const row of (data ?? []) as { idempotency_key: string; ledger_entries: { amount: number }[] | null }[]) {
        // le_select shows the driver only their own entry, which is the credit.
        const credit = (row.ledger_entries ?? []).reduce((sum, e) => sum + Math.max(0, Number(e.amount) || 0), 0);
        paid.set(row.idempotency_key.slice(KEY_PREFIX.length), credit);
      }
    } catch (err) {
      console.warn('[promo-subsidy] could not read the ledger', err);
      ids.forEach((id) => unread.add(id));
    }
  }
  return rides.map((ride) => ({
    ...ride,
    promo_subsidy_cup: unread.has(ride.id) ? null : (paid.get(ride.id) ?? 0),
  }));
}
