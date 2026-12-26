type Translate = (key: string, options?: Record<string, unknown>) => string;

/** "Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)" (00471), or before it "NETOPIA wallet recharge: 13600 CUP (~$20.00 USD)". */
const RECHARGE = /^(?:Recarga vía (\S+)|(\S+) wallet recharge): \d[\d.,]* CUP(?: \(~\$([^()\s]+) USD\))?$/;
/** "Refund of wallet recharge: -13600 CUP (~-$20.00 USD)" (00467); the dollars are "?" on an old one. */
const REFUND = /^Refund of wallet recharge: -\d[\d.,]* CUP(?: \(~-\$([^()\s]+) USD\))?$/;

const paid = (usd: string | undefined) => (usd && /^\d/.test(usd) ? ` (~$${usd} USD)` : '');

/** What the panel reads of a movement to show its text. */
export interface StoredMovement {
  type: string;
  reference_type?: string | null;
  description?: string | null;
}

/**
 * The text stored with a movement, as the panel shows it (TG-470). The server writes the amount of a
 * recharge and of its refund in CUP, and the row already says it in TriciCoin: it is left out, and what
 * was paid in dollars stays. Only for the movements of a card payment: the reason a person typed for an
 * adjustment is shown as it is, also when it reads like one of those. Null when there is no text.
 */
export function movementText(movement: StoredMovement | null | undefined, t: Translate): string | null {
  const text = movement?.description?.trim();
  if (!movement || !text) return null;
  if (movement.reference_type !== 'payment_intent') return text;
  const recharge = movement.type === 'recharge' ? RECHARGE.exec(text) : null;
  if (recharge) return t('wallet_admin.text_recharge', { provider: recharge[1] ?? recharge[2] }) + paid(recharge[3]);
  const refund = movement.type === 'refund' ? REFUND.exec(text) : null;
  if (refund) return t('wallet_admin.text_recharge_refund') + paid(refund[1]);
  return text;
}
