// ============================================================
// The driver's cover for the rider's discount (00481, 00560).
//
// On a ride with a promo code or a partner-place discount, complete_ride_and_pay
// pays the driver what the ride would have left without the discount: the
// difference comes from platform_promotions into the driver's TriciCoin credit,
// in a ledger transaction with the idempotency key `promo_subsidy:<ride id>`.
// The shared-ride discount is not covered. Screens that say what a ride left the
// driver add it; the driver can read that transaction (created_by is the driver)
// and their own entry in it.
// ============================================================

/** The ride columns that decide whether the server covers the discount. */
export interface DiscountCoverInput {
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
  promo_code_id?: string | null;
  partner_discount_cup?: number | null;
}

/** The idempotency key of the cover's ledger transaction for a ride. */
export const DISCOUNT_COVER_KEY_PREFIX = 'promo_subsidy:';

function whole(n: number | null | undefined): number {
  const value = Number(n);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/**
 * True when complete_ride_and_pay covers this ride's discount: a discount
 * beyond the shared-ride one, from a promo code or a partner place. Whether it
 * paid anything also depends on the amounts (a cover of 0 is not written).
 */
export function hasCoveredDiscount(ride: DiscountCoverInput): boolean {
  const promoDiscount = whole(ride.discount_amount_cup) - whole(ride.shared_ride_discount_cup);
  return promoDiscount > 0 && (ride.promo_code_id != null || whole(ride.partner_discount_cup) > 0);
}
