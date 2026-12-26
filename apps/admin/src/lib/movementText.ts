/** "Recarga vía NETOPIA: 13600 CUP (~$20.00 USD)" (00471), or before it "NETOPIA wallet recharge: 13600 CUP (~$20.00 USD)". */
const RECHARGE = /^(?:Recarga vía (\S+)|(\S+) wallet recharge): \d[\d.,]* CUP(?: \(~\$([^()\s]+) USD\))?$/;
/** "Refund of wallet recharge: -13600 CUP (~-$20.00 USD)" (00467); the dollars are "?" on an old one. */
const REFUND = /^Refund of wallet recharge: -\d[\d.,]* CUP(?: \(~-\$([^()\s]+) USD\))?$/;

const paid = (usd: string | undefined) => (usd && /^\d/.test(usd) ? ` (~$${usd} USD)` : '');

/**
 * The text stored with a movement, as the panel shows it (TG-470). The server writes the amount of a
 * recharge and of its refund in CUP, and the row already says it in TriciCoin: it is left out, and what
 * was paid in dollars stays. Every other text is shown as it was written, also one with an amount that
 * a person typed. Null when there is none.
 */
export function movementText(description: string | null | undefined): string | null {
  const text = description?.trim();
  if (!text) return null;
  const recharge = RECHARGE.exec(text);
  if (recharge) return `Recarga vía ${recharge[1] ?? recharge[2]}${paid(recharge[3])}`;
  const refund = REFUND.exec(text);
  if (refund) return `Devolución de una recarga${paid(refund[1])}`;
  return text;
}
