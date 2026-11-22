/**
 * The booking screen re-prices every 60 s (BUG-223). That refresh used to
 * clear the promo code's result, so "Código inválido" vanished within a minute
 * and a valid discount was dropped without a word: the button went back to the
 * full price and the ride was requested without the promotion (QA R5-08).
 *
 * The refresh now keeps the result and validates the code again only when the
 * fare the discount is computed from changed.
 */
export function promoNeedsRevalidation(s: {
  /** A code result (valid or not) is on screen after the refresh. */
  hasResult: boolean;
  /** discountBaseCup of the selected service before the refresh. */
  baseBefore: number;
  /** discountBaseCup of the selected service after the refresh. */
  baseAfter: number;
}): boolean {
  return s.hasResult && s.baseAfter > 0 && s.baseAfter !== s.baseBefore;
}
