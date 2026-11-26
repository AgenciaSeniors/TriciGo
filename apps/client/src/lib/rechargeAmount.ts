/**
 * The amount the recharge sheet opens with: the smallest preset the minimum
 * allows, so its chip is marked and "Pagar con tarjeta" is enabled from the
 * start. The sheet used to open empty with a grey "20" placeholder that looked
 * like a chosen amount while the button stayed disabled (QA R2-10).
 */
export function defaultRechargeAmountUsd(presetsUsd: readonly number[], minUsd: number): string {
  const preset = [...presetsUsd].sort((a, b) => a - b).find((amount) => amount >= minUsd);
  return String(preset ?? minUsd);
}

export type RechargeAmountIssue = 'below_min' | 'above_max' | null;

/**
 * Why an amount typed in the recharge sheet cannot be paid, so the preview
 * says it and "Pagar con tarjeta" stays disabled. Above the cap the button
 * used to stay enabled and the refusal was a toast behind the sheet (QA R8-04).
 * Null while there is no amount yet: the sheet shows nothing then.
 */
export function rechargeAmountIssue(usd: number, minUsd: number, maxUsd: number): RechargeAmountIssue {
  if (Number.isNaN(usd) || usd <= 0) return null;
  if (usd < minUsd) return 'below_min';
  // A pasted "1e400" parses to Infinity: above any cap (money review).
  if (usd > maxUsd) return 'above_max';
  return null;
}
