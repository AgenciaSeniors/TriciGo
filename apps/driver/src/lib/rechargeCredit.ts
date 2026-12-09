// ============================================================
// How many CUP a card recharge credits, as the server works it out (TG-111).
//
// The server (supabase/functions/create-netopia-payment-intent/index.ts) credits
// `Math.round(amount_usd * rate)` CUP of TriciCoin (1 TriciCoin = 1 CUP), where
// `rate` is the `exchange_rates` row with `is_current = true`, read when the
// payment intent is created. getFreshFx (supabase/functions/_shared/fx-freshness.ts)
// refuses that rate when it is older than `platform_config.exchange_rate_max_age_hours`
// (24 h when missing or not positive, clamped to 1..72 h), and then the recharge
// fails with `fx_unavailable`. This file mirrors those rules; keep them in step.
//
// What the app shows is an estimate: the rate is read again when the driver
// taps "Pagar con tarjeta", and the sync job can change it in between.
// ============================================================

const DEFAULT_MAX_AGE_HOURS = 24;
const MIN_MAX_AGE_HOURS = 1;
const MAX_MAX_AGE_HOURS = 72;

/** The parts of an `exchange_rates` row this needs. */
export interface RechargeRateRow {
  usd_cup_rate: number | string | null;
  fetched_at?: string | null;
  created_at?: string | null;
}

/** `platform_config.exchange_rate_max_age_hours`, read like getFreshFx's resolveMaxAgeHours. */
export function rechargeRateMaxAgeHours(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(String(raw ?? '').replace(/"/g, '').trim());
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MAX_AGE_HOURS;
  return Math.min(Math.max(n, MIN_MAX_AGE_HOURS), MAX_MAX_AGE_HOURS);
}

/**
 * The rate the server would accept now, or null when it would refuse it
 * (no rate, not a positive number, no timestamp, or too old). A timestamp in
 * the future counts as stale, as on the server.
 */
export function usableRechargeRate(
  row: RechargeRateRow | null | undefined,
  maxAgeHours: number,
  nowMs: number,
): number | null {
  const rate = Number(row?.usd_cup_rate);
  const stamp = row?.fetched_at ?? row?.created_at;
  if (!Number.isFinite(rate) || rate <= 0 || !stamp) return null;
  const ageHours = Math.abs(nowMs - new Date(stamp).getTime()) / 3_600_000;
  if (!Number.isFinite(ageHours) || ageHours > maxAgeHours) return null;
  return rate;
}

/** CUP credited for `amountUsd` at `rate`, rounded like the server; null when there is no rate or amount. */
export function rechargeCreditCup(amountUsd: number, rate: number | null): number | null {
  if (rate == null || !Number.isFinite(amountUsd) || amountUsd <= 0) return null;
  return Math.round(amountUsd * rate);
}
