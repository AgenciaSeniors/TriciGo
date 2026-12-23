// ============================================================
// What the server paid the driver for the rider's discount, read from the
// ledger (TG-109). complete_ride_and_pay writes it as the transaction
// `promo_subsidy:<ride id>` (00481, 00560): the platform's entry is negative
// and the driver's entry, on their TriciCoin credit, is positive.
//
// RLS lets the driver read the transaction (created_by is the driver) and only
// their own entry in it, so the positive entries are the cover. An admin sees
// both entries; the positive one is still the driver's.
//
// Reading what was paid, not recomputing it: the server uses the commission
// rate of the moment the ride closed, and a later change of the rate would make
// a recomputed cover wrong.
// ============================================================

import { getSupabaseClient } from '../client';
import { DISCOUNT_COVER_KEY_PREFIX, hasCoveredDiscount, type DiscountCoverInput } from '@tricigo/utils';

/** Idempotency keys per request: 100 keys of ~50 characters keep the URL well under its limit. */
const KEYS_PER_REQUEST = 100;

/**
 * Only ride ids go into the filter: postgrest-js quotes a value with `,()` but does not escape
 * a `"` inside it, so a crafted string could add keys of its own. RLS would still hide other
 * drivers' rows; this keeps the filter to what the caller meant.
 */
const RIDE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CoverRow {
  idempotency_key: string;
  ledger_entries: { amount: number | null }[] | null;
}

/**
 * The cover the server paid for each ride, in CUP (1 TriciCoin = 1 CUP). A ride
 * with no cover transaction is not in the map. Throws when the ledger cannot be
 * read: callers decide whether a figure without it is acceptable.
 */
export async function fetchDiscountCovers(rideIds: readonly string[]): Promise<Map<string, number>> {
  const covers = new Map<string, number>();
  const ids = [...new Set(rideIds)].filter((id) => RIDE_ID.test(id));
  if (ids.length === 0) return covers;
  const supabase = getSupabaseClient();
  for (let i = 0; i < ids.length; i += KEYS_PER_REQUEST) {
    const keys = ids.slice(i, i + KEYS_PER_REQUEST).map((id) => `${DISCOUNT_COVER_KEY_PREFIX}${id}`);
    const { data, error } = await supabase
      .from('ledger_transactions')
      .select('idempotency_key, ledger_entries(amount)')
      .in('idempotency_key', keys)
      .eq('status', 'posted');
    if (error) throw error;
    for (const row of (data ?? []) as unknown as CoverRow[]) {
      const rideId = row.idempotency_key.slice(DISCOUNT_COVER_KEY_PREFIX.length);
      const paid = (row.ledger_entries ?? []).reduce(
        (sum, entry) => sum + Math.max(Number(entry.amount) || 0, 0),
        0,
      );
      if (paid > 0) covers.set(rideId, (covers.get(rideId) ?? 0) + paid);
    }
  }
  return covers;
}

/**
 * The rows with `discount_cover_cup` set: the cover paid for a ride with a covered
 * discount, 0 for any other. Only rides whose discount the server covers are looked
 * up, so most lists cost no extra request. Never throws: if the ledger cannot be
 * read, the rows with a covered discount come back without the field and with
 * `discount_cover_unknown: true`, and the error is logged. A figure that includes
 * such a row is not final: callers say so ("~") or keep the figure they had.
 */
export async function attachDiscountCovers<T extends DiscountCoverInput & { id: string }>(
  rows: readonly T[],
): Promise<(T & { discount_cover_cup?: number; discount_cover_unknown?: boolean })[]> {
  const covered = rows.filter(hasCoveredDiscount).map((r) => r.id);
  if (covered.length === 0) return rows.map((r) => ({ ...r, discount_cover_cup: 0 }));
  try {
    const covers = await fetchDiscountCovers(covered);
    return rows.map((r) => ({ ...r, discount_cover_cup: covers.get(r.id) ?? 0 }));
  } catch (err) {
    console.warn('[discount-cover] ledger read failed; the earnings leave the cover out', err);
    return rows.map((r) => (hasCoveredDiscount(r) ? { ...r, discount_cover_unknown: true } : { ...r, discount_cover_cup: 0 }));
  }
}
