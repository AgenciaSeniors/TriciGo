// ============================================================
// TriciGo — Currency Utilities
//
// Storage conventions (post-rebase):
//   TRC = whole units (INTEGER, 1 TRC = 1 CUP)
//   CUP = whole pesos (INTEGER, 500 = 500 CUP = 500 TRC)
//   USD = derived from exchange rate (1 USD = X CUP/TRC)
//
// Exchange: 1 TRC = 1 CUP.  USD conversion via eltoque rate.
// ============================================================

/** Default USD/CUP exchange rate used as fallback when API is unavailable. */
export const DEFAULT_EXCHANGE_RATE = 520;

/** Guard: return 0 for NaN, Infinity, or undefined values. */
function safeNum(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

// ──────────────────────────────────────────────
// TRC / CUP Formatting (1:1 peg)
// ──────────────────────────────────────────────

/**
 * The name people see for the currency (TG-81, Eduardo 2026-12-08): one name,
 * "TriciCoin", never "TC", "TRC" or "créditos de viaje". Identifiers in code and
 * data (`tricicoin`, `trc`, `*_trc`) stay as they are.
 */
export const TRICICOIN_NAME = 'TriciCoin';

/**
 * Format TRC whole units for fare display.
 * Since 1 TRC = 1 CUP, amount is always an integer.
 *
 *   formatTRC(500) → "500 TriciCoin"
 *   formatTRC(1500) → "1,500 TriciCoin"
 */
export function formatTRC(amount: number): string {
  const formatted = Math.round(safeNum(amount)).toLocaleString('es-CU');
  return `${formatted} ${TRICICOIN_NAME}`;
}

/**
 * Format TriciCoin balance for wallet display (legacy CUP-pegged unit).
 *
 *   formatTriciCoin(5000) → "5,000 TriciCoin"
 *
 * @deprecated for wallet balance headers post Wallet v2 phase 1 migration
 *  (00242). Use `formatTriciCoinUsd(usdCents)` for new surfaces. This
 *  helper stays in use for ride fares, platform-internal accounting,
 *  and any context where TC still represents CUP-pegged whole units.
 */
export function formatTriciCoin(amount: number): string {
  return `${formatTriciCoinNumber(amount)} ${TRICICOIN_NAME}`;
}

/**
 * The amount of `formatTriciCoin` without the name, for a screen that prints
 * the unit apart (the panel's KPI tiles). Cutting the name off the formatted
 * text breaks when the name changes (TG-81).
 *
 *   formatTriciCoinNumber(5000) → "5,000"
 */
export function formatTriciCoinNumber(amount: number): string {
  return Math.max(0, Math.round(safeNum(amount))).toLocaleString('es-CU');
}

/**
 * Format a CUP-pegged whole-TriciCoin amount with the full brand name.
 * Same as `formatTriciCoin` now that every surface spells the name out (TG-81).
 *
 *   formatTriciCoinName(500)   → "500 TriciCoin"
 *   formatTriciCoinName(1500)  → "1,500 TriciCoin"
 */
export function formatTriciCoinName(amount: number): string {
  const formatted = Math.max(0, Math.round(safeNum(amount))).toLocaleString('es-CU');
  return `${formatted} ${TRICICOIN_NAME}`;
}

/**
 * Wallet v2 phase 2: format an USD-cents balance as the new TriciCoin
 * unit (1 TC ≡ 1 USD per spec §1).
 *
 *   formatTriciCoinUsd(1941)                 → "$19.41"
 *   formatTriciCoinUsd(1941, { withSymbol }) → "19.41 TriciCoin"
 *   formatTriciCoinUsd(1941, { compact })    → "$19" (rounded, for chips)
 *
 * For the dual-line header pattern, pair this with `formatCupApprox`:
 *   $19.41             ← formatTriciCoinUsd(1941)
 *   ≈ 10,287 CUP        ← formatCupApprox(1941, rate)
 */
export function formatTriciCoinUsd(
  usdCents: number,
  opts: { withSymbol?: boolean; compact?: boolean } = {},
): string {
  const usd = safeNum(usdCents) / 100;
  if (opts.compact) {
    const rounded = Math.round(usd);
    return opts.withSymbol ? `${rounded} ${TRICICOIN_NAME}` : `$${rounded}`;
  }
  const formatted = usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return opts.withSymbol ? `${formatted} ${TRICICOIN_NAME}` : `$${formatted}`;
}

/**
 * Wallet v2 phase 2: render the CUP equivalence of a USD-cents balance
 * at the current exchange rate. Used as the muted secondary line under
 * the primary USD figure.
 *
 *   formatCupApprox(1941, 530) → "≈ 10,287 CUP"
 */
export function formatCupApprox(usdCents: number, exchangeRate: number): string {
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) return '';
  const cup = Math.round((safeNum(usdCents) / 100) * exchangeRate);
  return `≈ ${cup.toLocaleString('es-CU')} CUP`;
}

/** USD-cents → numeric USD (e.g. 1941 → 19.41). */
export function centsToUsd(cents: number): number {
  return safeNum(cents) / 100;
}

/**
 * TG-122: a signed movement amount in CUP. A credit is prefixed with "+" once, a debit keeps its
 * "-", zero has no sign. A missing or non-finite amount is "" (never shown as zero); callers hide
 * the amount. Unlike `formatTriciCoin` it never clamps a negative.
 *
 *   formatSignedCUP(5000) → "+5,000 CUP"
 *   formatSignedCUP(-1)   → "-1 CUP"
 */
export function formatSignedCUP(amount: number | null | undefined): string {
  return signedWhole(amount, 'CUP');
}

/** TG-122: `formatSignedCUP` with the TriciCoin name, for screens that name the currency. */
export function formatSignedTriciCoin(amount: number | null | undefined): string {
  return signedWhole(amount, TRICICOIN_NAME);
}

function signedWhole(amount: number | null | undefined, unit: string): string {
  if (amount == null || !Number.isFinite(amount)) return '';
  const rounded = Math.round(amount);
  const sign = rounded > 0 ? '+' : rounded < 0 ? '-' : '';
  return `${sign}${Math.abs(rounded).toLocaleString('es-CU')} ${unit}`;
}

/**
 * Format CUP whole pesos for display.
 *
 *   formatCUP(150) → "150 CUP"
 *   formatCUP(1500) → "1,500 CUP"
 */
export function formatCUP(cupPesos: number): string {
  const formatted = Math.round(cupPesos).toLocaleString('es-CU');
  return `${formatted} CUP`;
}

// ──────────────────────────────────────────────
// A ride's money: one unit on every screen (TG-102)
// ──────────────────────────────────────────────

/** What decides the unit a ride's amounts are shown in to its rider. */
export interface RideAmountUnitInput {
  payment_method?: string | null;
  is_split?: boolean | null;
}

/**
 * True when the rider reads a ride's amounts in TriciCoin: paid in full with
 * TriciCoin and not split. Cash, mixed, corporate and split rides show CUP.
 * The driver's rule is another one: driverRideUnit, farePresentation.ts.
 */
export function rideAmountsInTriciCoin(ride: RideAmountUnitInput): boolean {
  return ride.payment_method === 'tricicoin' && ride.is_split !== true;
}

/**
 * A ride's fare, discount, waiting charge, tip or total, in the ride's unit
 * (`rideAmountsInTriciCoin`). The amount is always the CUP number the server
 * keeps (`*_cup`, 1 TriciCoin = 1 CUP since 00379), never a `*_trc` field:
 * rides completed before 00379 hold USD cents there (435 for 4,268 CUP).
 *
 *   formatRideAmount({ payment_method: 'tricicoin' }, 4308) → "4,308 TriciCoin"
 *   formatRideAmount({ payment_method: 'cash' }, 4308)      → "4,308 CUP"
 */
export function formatRideAmount(ride: RideAmountUnitInput, cup: number): string {
  return rideAmountsInTriciCoin(ride) ? formatTRC(cup) : formatCUP(cup);
}

/** `formatRideAmount` bound to one ride, for a screen that prints several amounts. */
export function rideAmountFormatter(ride: RideAmountUnitInput): (cup: number) => string {
  return (cup) => formatRideAmount(ride, cup);
}

// ──────────────────────────────────────────────
// USD Formatting & Conversion (via exchange rate)
// ──────────────────────────────────────────────

/**
 * Convert CUP (whole pesos) to USD using the exchange rate.
 *
 * Use this for ANY display that shows the "USD equivalent" of a fare,
 * balance, or transaction amount. The formula is just `cup / rate`.
 *
 * IMPORTANT — prefer this over `trcToUsd()` when the source value comes
 * from `rides.final_fare_*` columns. Since the Wallet v2 migration
 * (~2026-04-08), the `complete_ride_and_pay` RPC writes
 * `rides.final_fare_trc` as **USD-cents** (via the SQL helper
 * `cup_to_trc_centavos`), NOT as CUP-pegged 1:1. Dividing USD-cents
 * by the exchange rate gives ~5.5× wrong USD. `final_fare_cup` is
 * always genuine CUP and safe to pass here in both regimes.
 *
 * @param cup - amount in CUP whole pesos (e.g. 1440)
 * @param exchangeRate - 1 USD = X CUP (e.g. 555)
 * @returns USD amount (e.g. 1440/555 = 2.5946)
 */
export function cupToUsd(cup: number, exchangeRate: number): number {
  if (!Number.isFinite(cup) || exchangeRate <= 0 || !Number.isFinite(exchangeRate)) return 0;
  return cup / exchangeRate;
}

/**
 * Convert TRC to USD using the exchange rate.
 *
 * @deprecated For fare display, prefer `cupToUsd(final_fare_cup, rate)`.
 * Since the Wallet v2 migration (~2026-04-08), `rides.final_fare_trc`
 * is stored as USD-cents (not CUP-pegged 1:1), so this function gives
 * ~5.5× wrong result when called with `final_fare_trc`. Safe to use
 * with values that ARE genuinely CUP-pegged TRC: `estimated_fare_trc`,
 * `wallet_accounts.balance` (legacy), or any TRC where 1 TRC = 1 CUP.
 *
 * @param trc - amount in TRC whole units, assumed CUP-pegged 1:1
 * @param exchangeRate - 1 USD = X CUP/TRC (e.g. 520)
 * @returns USD amount (e.g. 500/520 = 0.9615)
 */
export function trcToUsd(trc: number, exchangeRate: number): number {
  if (!Number.isFinite(trc) || exchangeRate <= 0 || !Number.isFinite(exchangeRate)) return 0;
  return trc / exchangeRate;
}

/**
 * Dollar value of a wallet balance, as the wallet screen shows it: the USD
 * anchor when the wallet has one (00443/00458: the protected dollar value,
 * which the daily revaluation follows), otherwise the balance over the day's
 * rate. The home card divided by the rate even for anchored wallets, so the
 * same balance read "$48.18" there and "≈ $48.71" in the wallet until the
 * daily revaluation caught up (QA R2-09).
 */
export function balanceUsdValue(
  availableTrc: number,
  anchorUsdCents: number | null | undefined,
  exchangeRate: number,
): number {
  if (anchorUsdCents != null && Number.isFinite(anchorUsdCents)) return anchorUsdCents / 100;
  return trcToUsd(availableTrc, exchangeRate);
}

/**
 * The dollar line under a wallet balance (TG-97, approved 2026-12-06): the equivalent of the WHOLE
 * balance at the day's rate and, apart, the part with a protected value (the USD anchor, 00443).
 * Only money paid in dollars or earned from TriciCoin rides is anchored; promos, bonuses and admin
 * credits are `unbacked_cup` (00446). Showing the anchor next to the whole balance read as if
 * 5,371 CUP were worth $1.48.
 *
 *  - `protectedUsd`: the anchor in dollars, or null when there is none, nothing to protect, or it
 *    rounds to $0.00: "$0.00 con valor protegido" protects nothing (TG-122).
 *  - `allProtected`: the whole balance is anchored (no unbacked part). An unknown unbacked part is
 *    never read as "all of it".
 *
 * A driver's wallet can owe and have dollars (00860): then the balance is what is left of them after
 * a debt in pesos, more dollars than it shows, and it does not keep their value. It protects nothing.
 */
export function walletUsdBreakdown(input: {
  balanceCup: number;
  usdCupRate: number;
  anchorUsdCents: number | null | undefined;
  unbackedCup: number | null | undefined;
  debtCup?: number | null;
}): { equivalentUsd: number; protectedUsd: number | null; allProtected: boolean } {
  const equivalentUsd = trcToUsd(input.balanceCup, input.usdCupRate);
  const anchor = input.anchorUsdCents;
  const protectedUsd =
    input.balanceCup > 0 && !input.debtCup && anchor != null && Number.isFinite(anchor) && Math.round(anchor) >= 1 ? anchor / 100 : null;
  const allProtected = protectedUsd != null && input.unbackedCup === 0;
  return { equivalentUsd, protectedUsd, allProtected };
}

/**
 * Convert USD to TRC (= CUP) using the exchange rate.
 *
 * @param usd - amount in USD (e.g. 9.62)
 * @param exchangeRate - 1 USD = X CUP/TRC (e.g. 520)
 * @returns TRC whole units (e.g. 9.62 × 520 = 5002)
 */
export function usdToTrc(usd: number, exchangeRate: number): number {
  if (!Number.isFinite(usd) || !Number.isFinite(exchangeRate)) return 0;
  return Math.round(usd * exchangeRate);
}

/**
 * Format a USD amount for display.
 *
 *   formatUSD(0.96) → "$0.96"
 *   formatUSD(9.62) → "$9.62"
 *   formatUSD(1500) → "$1,500.00"
 */
export function formatUSD(usd: number): string {
  return `$${safeNum(usd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Format a dollar amount with an explicit USD suffix and the same es-CU separators
 * formatCUP uses, so a peso amount and its dollar equivalent on one line read alike.
 */
export function formatUSDWithCode(usd: number, { omitWholeDecimals = false } = {}): string {
  const amount = safeNum(usd);
  const formatted = amount.toLocaleString('es-CU', {
    useGrouping: true,
    minimumFractionDigits: omitWholeDecimals && Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${formatted} USD`;
}

/**
 * Format TRC amount as its USD equivalent.
 *
 * @param trc - amount in TRC whole units
 * @param exchangeRate - 1 USD = X CUP/TRC
 *
 *   formatTRCasUSD(500, 520) → "$0.96"
 */
export function formatTRCasUSD(trc: number, exchangeRate: number): string {
  return formatUSD(trcToUsd(trc, exchangeRate));
}

// ──────────────────────────────────────────────
// Multi-Currency Display
// ──────────────────────────────────────────────

/**
 * Format an amount in all three currencies simultaneously.
 * Since TRC = CUP (1:1), both show the same number.
 *
 * @param amount - amount in TRC/CUP whole units
 * @param exchangeRate - 1 USD = X CUP/TRC (e.g. 520)
 *
 *   formatMultiCurrency(500, 520) → "500 TriciCoin / 500 CUP / $0.96 USD"
 */
export function formatMultiCurrency(amount: number, exchangeRate: number): string {
  const trc = formatTRC(amount);
  const cup = formatCUP(amount);
  const usd = formatTRCasUSD(amount, exchangeRate);
  return `${trc} / ${cup} / ${usd}`;
}

/**
 * Get all three currency representations as an object.
 * Useful for UI components that display them separately.
 */
export function getMultiCurrencyValues(
  amount: number,
  exchangeRate: number,
): { trc: string; cup: string; usd: string; usdRaw: number } {
  return {
    trc: formatTRC(amount),
    cup: formatCUP(amount),
    usd: formatTRCasUSD(amount, exchangeRate),
    usdRaw: trcToUsd(amount, exchangeRate),
  };
}

// ──────────────────────────────────────────────
// TRC ↔ CUP Conversion (identity — 1:1 peg)
// ──────────────────────────────────────────────

/**
 * Convert CUP to TRC. Since 1 TRC = 1 CUP, returns the same value.
 * Kept for semantic clarity in code.
 */
export function cupToTrc(cupPesos: number): number {
  return cupPesos;
}

/**
 * Convert TRC to CUP. Since 1 TRC = 1 CUP, returns the same value.
 * Kept for semantic clarity in code.
 */
export function trcToCup(trc: number): number {
  return trc;
}

// ──────────────────────────────────────────────
// Legacy Compatibility
// ──────────────────────────────────────────────

/**
 * @deprecated TRC no longer uses centavos. Use whole units directly.
 * Kept temporarily for migration. Will be removed.
 */
export function centavosToUnits(centavos: number): number {
  return centavos / 100;
}

/**
 * @deprecated TRC no longer uses centavos. Use whole units directly.
 * Kept temporarily for migration. Will be removed.
 */
export function unitsToCentavos(units: number): number {
  return Math.round(units * 100);
}

/**
 * @deprecated Use cupToTrc() instead. CUP/TRC are now 1:1.
 */
export function cupToTrcCentavos(cupPesos: number, exchangeRate: number): number {
  // Legacy: convert CUP to old TRC centavos — now just returns CUP since 1:1
  return cupPesos;
}

/**
 * @deprecated Use trcToCup() instead. CUP/TRC are now 1:1.
 */
export function trcCentavosToCupPesos(trcCentavos: number, exchangeRate: number): number {
  // Legacy: was centavos-based — now just identity
  return trcCentavos;
}

/**
 * @deprecated Use formatTriciCoin() or formatTRC() instead.
 */
export function formatCurrency(
  amount: number,
  options: {
    symbol?: string;
    showSymbol?: boolean;
    locale?: string;
    minimumFractionDigits?: number;
    maximumFractionDigits?: number;
  } = {},
): string {
  const {
    symbol = TRICICOIN_NAME,
    showSymbol = true,
    locale = 'es-CU',
    minimumFractionDigits = 0,
    maximumFractionDigits = 0,
  } = options;

  const formatted = Math.round(amount).toLocaleString(locale, {
    minimumFractionDigits,
    maximumFractionDigits,
  });

  if (!showSymbol) return formatted;
  return `${formatted} ${symbol}`;
}

// ──────────────────────────────────────────────
// RECARGA V2 — wallet recharge fee math
// ──────────────────────────────────────────────

/** Fee percentage (RECARGA V2 — additive on top of the net amount). */
export const RECHARGE_FEE_PCT = 0.03;
/** Floor on the fee so micro-recharges remain economically viable. */
export const RECHARGE_FEE_MIN_USD = 0.5;

/** Recarga V2 per-customer-tier amount limits (USD). */
export const RECHARGE_LIMITS = {
  customer: { min: 20, max: 500 },
  corporate: { min: 100, max: 10_000 },
} as const;

/**
 * Compute the additive service fee for a wallet recharge of `amountUsd`.
 * Mirror of the math in `create-netopia-payment-intent`. Kept here so
 * UI previews (web wallet, client mobile, driver mobile) and the
 * receipt fallback all agree on the same number to the cent.
 *
 *   computeRechargeFeeUsd(20)   → 0.60
 *   computeRechargeFeeUsd(10)   → 0.50   (floor)
 *   computeRechargeFeeUsd(0)    → 0.50   (floor — guard before callers anyway)
 *   computeRechargeFeeUsd(NaN)  → 0      (safe under bad input)
 */
export function computeRechargeFeeUsd(amountUsd: number): number {
  const amt = safeNum(amountUsd);
  if (amt <= 0) return 0;
  return Math.max(Number((amt * RECHARGE_FEE_PCT).toFixed(2)), RECHARGE_FEE_MIN_USD);
}

/**
 * Total to charge the card given the user-picked NET amount. Additive
 * model — `amountUsd + fee`. Returned rounded to cents.
 *
 *   computeRechargeChargeUsd(20) → 20.60
 */
export function computeRechargeChargeUsd(amountUsd: number): number {
  const fee = computeRechargeFeeUsd(amountUsd);
  return Number((safeNum(amountUsd) + fee).toFixed(2));
}

/**
 * What a recharge brings to somebody who owes `owedCup` from one that was returned after they spent it
 * (00860, TG-493): it covers that first, up to the whole recharge, and the rest reaches the wallet.
 */
export function splitRechargeCup(creditedCup: number, owedCup: number): { covers: number; arrives: number; stillOwed: number } {
  const covers = Math.min(Math.max(safeNum(owedCup), 0), Math.max(safeNum(creditedCup), 0));
  return { covers, arrives: safeNum(creditedCup) - covers, stillOwed: Math.max(safeNum(owedCup), 0) - covers };
}

export type RechargeAmountProblem = 'empty' | 'invalid' | 'too_low' | 'too_high';

/**
 * Reads the amount a person typed for a recharge. `amountUsd` is set only when
 * the server would take it, so a fee or a total is never shown for an amount
 * that cannot be paid. "25,50" is 25.50; "25.5.5", "1,000" and "1e3" are not
 * amounts, and are never turned into another number.
 */
export function checkRechargeAmount(
  raw: string,
  limits: { min: number; max: number } = RECHARGE_LIMITS.customer,
): { amountUsd: number; problem: null } | { amountUsd: null; problem: RechargeAmountProblem } {
  const text = raw.trim();
  if (!text) return { amountUsd: null, problem: 'empty' };
  if (!/^\d+([.,]\d{0,2})?$/.test(text)) return { amountUsd: null, problem: 'invalid' };
  const amountUsd = Number(text.replace(',', '.'));
  if (amountUsd < limits.min) return { amountUsd: null, problem: 'too_low' };
  if (amountUsd > limits.max) return { amountUsd: null, problem: 'too_high' };
  return { amountUsd, problem: null };
}

// ──────────────────────────────────────────────
// Service Type → Vehicle Type Mapping
// ──────────────────────────────────────────────

/**
 * Map ServiceTypeSlug to VehicleType for filtering.
 *
 * 00263: 'auto_confort' resolves to 'confort' so the client UI
 * (eta-by-vehicle, nearby filters) can distinguish premium from
 * basic supply — matches the strict mapping in find_best_drivers.
 */
export function serviceTypeToVehicleType(
  slug: string,
): 'triciclo' | 'moto' | 'auto' | 'confort' | 'bicicleta' | null {
  if (slug.startsWith('triciclo')) return 'triciclo';
  if (slug.startsWith('moto')) return 'moto';
  if (slug === 'auto_confort') return 'confort';
  if (slug.startsWith('auto')) return 'auto';
  if (slug === 'bicicleta_envio') return 'bicicleta';
  return null;
}

/** Optional USD captions require a real, positive finite rate before formatting. */
export function isUsableUsdCupRate(rate: unknown): rate is number {
  return typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
}
