// ============================================================
// What the driver collects in cash, what TriciGo keeps and what stays with the
// driver, for one ride (TG-109).
//
// In a cash ride the money goes from hand to hand, so the driver app says the
// same three figures, with the same names, from the offer to the close:
// "Cobras en efectivo", "Comisión", "Te quedan".
//
// How the server moves the money (complete_ride_and_pay, 00340, 00481, 00637;
// handle_corporate_ride_completion, 00447):
//   - cash: the rider pays the whole fare in cash; the commission comes off the
//     driver's TriciCoin credit.
//   - tricicoin: the rider's balance pays; the driver's credit gets the fare
//     less the commission.
//   - mixed: the rider pays wallet_amount_cup from the balance and the rest in
//     cash; the credit gets the wallet part less the commission.
//   - corporate: the company pays; the credit gets the fare less the commission.
//   - a promo code (00481) or a partner-place discount (00560): the server pays
//     the driver what the ride would have left without the discount: (fare
//     before the discount + wait) less its commission. The difference comes from
//     platform_promotions to the driver's credit. The shared-ride discount is not
//     covered.
//   - a tip goes whole to the driver's credit (add_tip).
// The commission is ROUND(fare × rate), the fare being what the rider pays.
// After completion the exact commission is the server's (complete_ride_and_pay's
// answer): a company with a lower rate, or a rate changed since the ride was
// created, makes the live rate wrong. Without it the commission and what stays
// are still estimates, even on a closed ride.
//
// Before completion every figure is an estimate: the wait at the pickup is
// added only at completion, a stop added during the trip and the rider's raise
// change the fare, and on a TriciCoin ride a short balance turns the rest into
// cash (00637). Only final_fare_cup on a completed ride is fixed.
// ============================================================

import { hasCoveredDiscount } from '@tricigo/utils';

/** Where the ride is: an offer still searching, on the way, at the destination, or closed. */
export type DriverPaymentPhase = 'offer' | 'before' | 'arrived' | 'closed';

/** How the rider pays: in cash, from the TriciCoin balance, both, or the company pays. */
export type DriverPaymentKind = 'cash' | 'tricicoin' | 'mixed' | 'corporate';

export interface DriverPaymentView {
  phase: DriverPaymentPhase;
  kind: DriverPaymentKind;
  /** True only once the server fixed the amounts (final_fare_cup on a closed ride). */
  fixed: boolean;
  /** True when the commission (and so what stays) is the server's, not one from the live rate. */
  commissionExact: boolean;
  /** What the rider pays for the ride (the fare), in CUP. */
  fareCup: number;
  /** What the driver collects from the rider in cash, in CUP. */
  cashCup: number;
  /** What the rider pays from the TriciCoin balance (1 TriciCoin = 1 CUP). */
  walletCup: number;
  /** TriciGo's commission on the fare. */
  commissionCup: number;
  /** What TriciGo adds to the driver's credit for the rider's promo discount (00481). */
  promoCup: number;
  /** True when promoCup is what the server paid (read from the ledger), not a recomputation. */
  coverExact: boolean;
  /** The rider's tip, whole to the driver's credit (closed rides only). */
  tipCup: number;
  /** What stays with the driver: the fare less the commission, plus the promo cover and the tip. */
  netCup: number;
}

/** The ride columns the payment figures read. Loose, so tests and partial rows fit. */
export interface DriverPaymentInput {
  status: string;
  payment_method?: string | null;
  estimated_fare_cup?: number | null;
  final_fare_cup?: number | null;
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
  promo_code_id?: string | null;
  /** A partner-place discount (00559); the server covers it like a promo (00560). */
  partner_discount_cup?: number | null;
  /** A company account: the rider confirms "Ya terminé" even on a cash ride (00697). */
  corporate_account_id?: string | null;
  wallet_ratio?: number | null;
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
  wait_time_charge_cup?: number | null;
  tip_amount?: number | null;
  /** The commission the server charged (the RPC's answer or the final snapshot), when known. */
  commission_amount?: number | null;
  /** What the server paid for the discount (the ledger's `promo_subsidy:<ride>`), when read. */
  discount_cover_cup?: number | null;
}

/** The platform's default commission, the server's own fallback (00494). */
export const DEFAULT_COMMISSION_RATE = 0.15;

const BEFORE: ReadonlySet<string> = new Set([
  'accepted',
  'driver_en_route',
  'arrived_at_pickup',
  'in_progress',
]);

const KINDS: ReadonlySet<string> = new Set(['cash', 'tricicoin', 'mixed', 'corporate']);

/** The phase for a ride status, or null for a status the figures do not cover. */
export function driverPaymentPhase(status: string | null | undefined): DriverPaymentPhase | null {
  if (!status) return null;
  if (status === 'searching') return 'offer';
  if (BEFORE.has(status)) return 'before';
  if (status === 'arrived_at_destination') return 'arrived';
  if (status === 'completed' || status === 'disputed') return 'closed';
  return null;
}

function whole(n: number | null | undefined): number {
  const value = Number(n);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/**
 * ROUND of a positive amount the way Postgres rounds a numeric: half away from
 * zero on the decimal value. A double can sit a hair under the half
 * (100 × 0.145 = 14.4999…), where Math.round alone would round down.
 */
export function roundLikeServer(x: number): number {
  return Math.round(Number(x.toFixed(6)));
}

/** A rate the server would use: 0, a negative or 1 and above fall back to 15 % (00494). */
export function validCommissionRate(rate: number | null | undefined): number {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 && value < 1 ? value : DEFAULT_COMMISSION_RATE;
}

/**
 * What the server adds to the driver's credit for the rider's promo discount
 * (00481): the driver ends with what the ride would have left without it.
 */
function promoCover(
  ride: DriverPaymentInput,
  rate: number,
  driverEarnings: number,
  waitCup: number,
): number {
  if (!hasCoveredDiscount(ride)) return 0;
  const shared = whole(ride.shared_ride_discount_cup);
  const grossNoPromo = Math.max(whole(ride.estimated_fare_cup) - shared, 0) + waitCup;
  const driverShould = grossNoPromo - roundLikeServer(grossNoPromo * rate);
  return Math.max(driverShould - driverEarnings, 0);
}

/**
 * The three figures for this ride, or null when there is nothing true to say
 * (a canceled ride, an unknown method, no fare, a disputed ride never charged).
 *
 * `commissionRate` is platform_config.commission_rate (the server uses the
 * rate it snapshotted when the ride was created; both are the same unless the
 * rate changed in between).
 */
export function driverPaymentView(
  ride: DriverPaymentInput,
  commissionRate: number | null | undefined,
): DriverPaymentView | null {
  const phase = driverPaymentPhase(ride.status);
  const method = ride.payment_method ?? '';
  if (!phase || !KINDS.has(method)) return null;
  const kind = method as DriverPaymentKind;
  // Support can move a ride in progress to disputed (00098): it may never be charged.
  if (ride.status === 'disputed' && ride.final_fare_cup == null) return null;
  const rate = validCommissionRate(commissionRate);
  const fixed = phase === 'closed' && ride.final_fare_cup != null;

  // A discount can take the whole fare (a 100 % promo): the rider pays nothing and the driver
  // still has the cover, so only a ride with no estimate has nothing to say.
  if (!fixed && whole(ride.estimated_fare_cup) <= 0) return null;
  const fareCup = fixed
    ? whole(ride.final_fare_cup)
    : Math.max(whole(ride.estimated_fare_cup) - whole(ride.discount_amount_cup), 0);

  const commissionExact = fixed && ride.commission_amount != null;
  const commissionCup = commissionExact
    ? Math.min(whole(ride.commission_amount), fareCup)
    : roundLikeServer(fareCup * rate);
  const earnings = fareCup - commissionCup;
  const waitCup = fixed ? whole(ride.wait_time_charge_cup) : 0;
  // On a charged ride, what the server paid wins over the recomputation: the server used the
  // rate of the moment the ride closed.
  const coverExact = fixed && ride.discount_cover_cup != null;
  const promoCup = coverExact
    ? whole(ride.discount_cover_cup)
    : promoCover(ride, rate, earnings, waitCup);
  const tipCup = fixed ? whole(ride.tip_amount) : 0;

  let cashCup = 0;
  let walletCup = 0;
  if (kind === 'cash') {
    cashCup = fareCup;
  } else if (kind === 'tricicoin') {
    walletCup = fareCup;
  } else if (kind === 'mixed') {
    if (fixed && (ride.cash_amount_cup != null || ride.wallet_amount_cup != null)) {
      cashCup = ride.cash_amount_cup != null
        ? Math.min(whole(ride.cash_amount_cup), fareCup)
        : Math.max(fareCup - whole(ride.wallet_amount_cup), 0);
      walletCup = fareCup - cashCup;
    } else {
      const ratio = Math.min(Math.max(Number(ride.wallet_ratio) || 0, 0), 1);
      walletCup = roundLikeServer(fareCup * ratio);
      cashCup = fareCup - walletCup;
    }
  }

  return {
    phase,
    kind,
    fixed,
    commissionExact,
    fareCup,
    cashCup,
    walletCup,
    commissionCup,
    promoCup,
    coverExact,
    tipCup,
    netCup: earnings + promoCup + tipCup,
  };
}
