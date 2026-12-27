/**
 * The booking screen re-prices every 60 s (BUG-223). That refresh used to
 * clear the promo code's result, so "Código inválido" vanished within a minute
 * and a valid discount was dropped without a word: the button went back to the
 * full price and the ride was requested without the promotion (QA R5-08).
 *
 * The refresh now keeps the result and validates the code again only when the
 * fare the discount is computed from changed. An answer that said no to a fare
 * says it at any fare (TG-84): asking again could only take the message away.
 */
export function promoNeedsRevalidation(s: {
  /** The result after the refresh. Without `fareCup` it answered no fare: "choose a destination first". */
  result: { valid: boolean; fareCup?: number } | null;
  /** discountBaseCup of the selected service before the refresh. */
  baseBefore: number;
  /** discountBaseCup of the selected service after the refresh. */
  baseAfter: number;
}): boolean {
  if (!s.result || (!s.result.valid && s.result.fareCup != null)) return false;
  return s.baseAfter > 0 && s.baseAfter !== s.baseBefore;
}
