// ============================================================
// What the driver collects in cash, what TriciGo keeps and what stays with the
// driver, for one ride (TG-109).
//
// In a cash ride the money goes from hand to hand, so the driver app says the
// same three figures, with the same names, from the offer to the history:
// "Cobras en efectivo", "Comisión", "Te quedan".
//
// Nothing here works out a price. The figures are the ones of farePresentation
// (TG-36), the same as the trip's lines, the lists, the PDF and the e-mail:
//   - until the server charges the ride, driverExpectedFare;
//   - from then on, driverFare, with the commission the server charged and the
//     subsidy it paid. One that was not read is null, and so is what stays: a
//     figure without it would be a smaller amount passed off as the real one.
// What this adds is who pays the fare, and so how much of it is cash
// (complete_ride_and_pay, 00340, 00637; handle_corporate_ride_completion, 00447):
//   - cash: the rider pays the whole fare in cash; the commission comes off the
//     driver's TriciCoin credit.
//   - tricicoin: the rider's balance pays; the credit gets the fare less the commission.
//   - mixed: the rider pays wallet_amount_cup from the balance and the rest in
//     cash; the credit gets the wallet part less the commission.
//   - corporate: the company pays; the credit gets the fare less the commission.
//
// Before completion every figure is an estimate: the wait at the pickup is
// added only at completion, a stop added during the trip and the rider's raise
// change the fare, and on a TriciCoin ride a short balance turns the rest into
// cash (00637). Only final_fare_cup on a completed ride is fixed.
//
// Each figure is confirmed, estimated ("~") or unknown (moneyFigure.ts), and that is decided here, never
// on a screen. What is unknown, and so is not said:
//   - before the charge, the commission of a ride with a company account, however it is paid: the
//     server charges the company's own rate (00537), which the ride does not carry. What stays is the
//     same at either rate, so it is said;
//   - in an offer, also what stays from a company's shipment: one of the business pilot keeps 15 % and
//     its own share (00848), and nothing in the ride says that it is of the pilot;
//   - after the charge, a commission or a subsidy that was not read, and what depends on it;
//   - the two parts of a mixed ride until they are on the row (chargedMixed).
// ============================================================

import {
  chargedMixed, confirmedFigure, driverExpectedFare, driverFare, estimatedFigure, roundLikeServer, sayFigure, UNKNOWN_FIGURE,
  type DriverFareMoney, type MoneyFigure,
} from '@tricigo/utils';

/** Where the ride is: an offer still searching, on the way, at the destination, or closed. */
export type DriverPaymentPhase = 'offer' | 'before' | 'arrived' | 'closed';

/** How the rider pays: in cash, from the TriciCoin balance, both, or the company pays. */
export type DriverPaymentKind = 'cash' | 'tricicoin' | 'mixed' | 'corporate';

export interface DriverPaymentView {
  phase: DriverPaymentPhase;
  kind: DriverPaymentKind;
  /** True only once the server fixed the amounts (final_fare_cup on a closed ride). */
  fixed: boolean;
  /** What is paid for the ride (the fare). */
  fare: MoneyFigure;
  /** What the driver collects from the rider in cash. */
  cash: MoneyFigure;
  /** What the rider pays of the fare from the TriciCoin balance (1 TriciCoin = 1 CUP). */
  wallet: MoneyFigure;
  /** TriciGo's commission on the fare. */
  commission: MoneyFigure;
  /** What TriciGo adds to the driver's credit for the rider's discount. */
  subsidy: MoneyFigure;
  /** What stays: the fare less the commission, plus the subsidy and the tip. */
  net: MoneyFigure;
}

/** The ride columns the payment figures read. Loose, so tests and partial rows fit. */
export interface DriverPaymentInput {
  status: string;
  /** Written with final_fare_cup when the server charges the ride. */
  completed_at?: string | null;
  payment_method?: string | null;
  estimated_fare_cup?: number | null;
  final_fare_cup?: number | null;
  discount_amount_cup?: number | null;
  shared_ride_discount_cup?: number | null;
  /** With one of these two TriciGo pays the driver back the rest of the discount (00560). */
  promo_code_id?: string | null;
  partner_discount_cup?: number | null;
  /** A company account, also on a ride the rider pays: the commission is the company's (00537). */
  corporate_account_id?: string | null;
  ride_mode?: string | null;
  /**
   * What stays with the driver, said by the server: a shipment of the business pilot keeps its own
   * commission (TG-447). Null when the server said the ride is not of the pilot; undefined while
   * nobody asked, as in an offer.
   */
  driver_share_cup?: number | null;
  wallet_ratio?: number | null;
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
  wait_time_charge_cup?: number | null;
  wait_time_minutes?: number | null;
  tip_amount?: number | null;
}

/** The platform's default commission, the server's own fallback (00494). */
export const DEFAULT_COMMISSION_RATE = 0.15;

const NOT_READ: DriverFareMoney = { commissionCup: null, commissionRate: null, subsidyCup: null };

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

/** A rate the server would use: 0, a negative or 1 and above fall back to 15 % (00494). */
export function validCommissionRate(rate: number | null | undefined): number {
  const value = Number(rate);
  return Number.isFinite(value) && value > 0 && value < 1 ? value : DEFAULT_COMMISSION_RATE;
}

/** Nothing, and it will not change: a company that pays never leaves cash to collect. */
const NOTHING = confirmedFigure(0);

/** How much of the fare is cash and how much comes from the balance. */
function paidParts(ride: DriverPaymentInput, kind: DriverPaymentKind, fareCup: number, fixed: boolean): Pick<DriverPaymentView, 'cash' | 'wallet'> {
  const figure = fixed ? confirmedFigure : estimatedFigure;
  if (kind === 'corporate') return { cash: NOTHING, wallet: NOTHING };
  if (kind === 'cash') return { cash: figure(fareCup), wallet: figure(0) };
  // Until the charge its 0 in cash is an estimate too: a short balance (00637) or an unanswered
  // "Ya terminé" (00697) turns it into cash.
  if (kind === 'tricicoin') return { cash: figure(0), wallet: figure(fareCup) };
  if (fixed) {
    return chargedMixed(ride)
      ? { cash: confirmedFigure(ride.cash_amount_cup ?? 0), wallet: confirmedFigure(ride.wallet_amount_cup ?? 0) }
      : { cash: UNKNOWN_FIGURE, wallet: UNKNOWN_FIGURE };
  }
  // complete_ride_and_pay: wallet = ROUND(fare × wallet_ratio), the rest in cash.
  const ratio = Math.min(Math.max(Number(ride.wallet_ratio) || 0, 0), 1);
  const walletCup = roundLikeServer(fareCup * ratio);
  return { cash: estimatedFigure(fareCup - walletCup), wallet: estimatedFigure(walletCup) };
}

/** The fare of a ride the server has not charged, however it is paid: also for a method the figures do not cover. */
export function expectedFareFigure(ride: DriverPaymentInput): MoneyFigure {
  return Number(ride.estimated_fare_cup) > 0
    ? estimatedFigure(driverExpectedFare(ride, DEFAULT_COMMISSION_RATE).fareCup)
    : UNKNOWN_FIGURE;
}

/** What the server recorded, or unknown when it was not read. */
function recorded(cup: number | null): MoneyFigure {
  return cup == null ? UNKNOWN_FIGURE : confirmedFigure(cup);
}

/**
 * The figures for this ride, or null when there is nothing true to say
 * (a canceled ride, an unknown method, no fare, a disputed ride never charged,
 * a charged one of which nothing was read).
 *
 * `commissionRate` is platform_config.commission_rate, for a ride the server has not charged.
 * `money` is what the server recorded about a charged one (useDriverFareMoney). Without the one
 * the ride needs, only the fare and the cash are known.
 */
export function driverPaymentView(
  ride: DriverPaymentInput,
  commissionRate: number | null | undefined,
  money?: DriverFareMoney | null,
): DriverPaymentView | null {
  const phase = driverPaymentPhase(ride.status);
  const method = ride.payment_method ?? '';
  if (!phase || !KINDS.has(method)) return null;
  const kind = method as DriverPaymentKind;
  // Closed and never charged: support can move a ride in progress to disputed (00098), and a dispute
  // settled without a charge leaves it completed, with no final fare and no completed_at (00187).
  if (phase === 'closed' && ride.final_fare_cup == null && (ride.status === 'disputed' || !ride.completed_at)) return null;

  if (phase === 'closed' && ride.final_fare_cup != null) {
    const read = money ?? NOT_READ;
    const { fareCup, commissionCup, keepsCup } = driverFare(ride, read);
    const parts = paidParts(ride, kind, fareCup, true);
    if (parts.cash.certainty === 'unknown' && commissionCup == null) return null;
    return {
      phase,
      kind,
      fixed: true,
      fare: confirmedFigure(fareCup),
      ...parts,
      commission: recorded(commissionCup),
      subsidy: recorded(read.subsidyCup),
      net: recorded(keepsCup),
    };
  }

  // A discount can take the whole fare (a 100 % promo): the rider pays nothing and the driver
  // still has the subsidy, so only a ride with no estimate has nothing to say.
  const fare = expectedFareFigure(ride);
  if (fare.certainty === 'unknown') return null;
  const { commissionCup, subsidyCup, keepsCup } = driverExpectedFare(ride, validCommissionRate(commissionRate));
  const view = (rest: Pick<DriverPaymentView, 'commission' | 'subsidy' | 'net'>): DriverPaymentView =>
    ({ phase, kind, fixed: false, fare, ...paidParts(ride, kind, fare.cup, false), ...rest });

  const ofCompany = ride.corporate_account_id != null || kind === 'corporate';
  if (ride.driver_share_cup != null) return view({ commission: UNKNOWN_FIGURE, subsidy: NOTHING, net: estimatedFigure(ride.driver_share_cup) });
  const shareUnknown = ofCompany && ride.ride_mode === 'cargo' && ride.driver_share_cup === undefined;
  if (commissionRate == null || shareUnknown) return view({ commission: UNKNOWN_FIGURE, subsidy: UNKNOWN_FIGURE, net: UNKNOWN_FIGURE });
  return view({
    commission: ofCompany ? UNKNOWN_FIGURE : estimatedFigure(commissionCup),
    subsidy: estimatedFigure(subsidyCup),
    net: estimatedFigure(keepsCup),
  });
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/** What a screen reader says of a figure: "unos 2,600 CUP" for an estimate, instead of "~". Null when it is not known. */
export function spokenFigure(t: Translate, figure: MoneyFigure, format: (cup: number) => string): string | null {
  return figure.certainty === 'estimated'
    ? t('driver:trip_payment.approx_spoken', { amount: format(figure.cup) })
    : sayFigure(figure, format);
}
