// ============================================================
// What the rider pays, how, and whether the figure is final (TG-109).
//
// In a cash ride the money goes from hand to hand, so the rider app has to say
// the figure and the method from the search to the arrival, and say only what
// it knows at the end.
//
// When the figure is final: complete_ride_and_pay writes final_fare_cup in the
// same UPDATE that marks the ride completed, and nothing before that fixes it.
// Until then the fare can still change:
//   - the wait at the pickup is charged only at completion (calculate_wait_charge),
//     so a driver who waited past the free minutes adds to the fare;
//   - a stop added during the trip raises the estimate (recalc trigger, 00386);
//   - the rider's own raise while searching (00708) and support's change of
//     vehicle type (00628) change it before pickup;
//   - a ride without an estimate snapshot is charged from the trail (legacy path);
//   - on a TriciCoin or mixed ride the wallet pays only what it holds and the
//     rest goes to cash (00637), and an unanswered "Ya terminé" can be charged
//     in cash (00697).
// So every figure before completion is an estimate, and one the server recorded is confirmed. What
// this device does not know is unknown (moneyFigure.ts), and it is not said:
//   - the rider's part while the invites of a split ride have not been read, or while an invitee who
//     accepted has not been charged on this device yet;
//   - the two parts of a mixed ride until they are on the row (chargedMixed);
//   - what was charged to a company for a shipment. One of the business pilot takes at most what was
//     reserved: what the wait adds stays pending until the business approves it (00849), and the
//     charge itself can come minutes later. Nothing in the ride says that it is of the pilot, so it is
//     not said of any company's shipment.
//
// The rider app (RidePaymentLine) and the web ride page say it with the same
// rule and the same texts (`rider:ride_payment.*`).
// ============================================================

import { isChargedSplit, requesterOwnPayment, requesterShareTrc, type OwnPaymentSplit } from './fareSplit';
import { riderExpectedFareCup } from './farePresentation';
import { formatCUP, formatTRC } from './currency';
import { confirmedFigure, estimatedFigure, sayFigure, UNKNOWN_FIGURE, type MoneyFigure } from './moneyFigure';
import { roundLikeServer } from './serverRounding';

/** Where the ride is, for the payment line: before the destination, at it, or closed. */
export type RidePaymentPhase = 'before' | 'arrived' | 'closed';

/** How the rider pays: in cash, from the TriciCoin balance, both, or the company pays. */
export type RidePaymentKind = 'cash' | 'tricicoin' | 'mixed' | 'corporate';

export interface RidePaymentView {
  phase: RidePaymentPhase;
  kind: RidePaymentKind;
  /** True only once the server fixed the fare (final_fare_cup on a closed ride). */
  fixed: boolean;
  /** What the rider hands the driver in cash. */
  cash: MoneyFigure;
  /** What comes off the rider's TriciCoin balance (1 TriciCoin = 1 CUP). */
  wallet: MoneyFigure;
  /** What the company pays. */
  company: MoneyFigure;
  /**
   * A tip add_tip took from the balance (it always debits customer_cash), when
   * it is not already in `wallet`: on a closed cash or company ride.
   */
  tip: MoneyFigure;
}

/** The ride columns the payment line reads. Loose, so tests and partial rows fit. */
export interface RidePaymentInput {
  status: string;
  /** Written with final_fare_cup when the server charges the ride. */
  completed_at?: string | null;
  payment_method?: string | null;
  ride_mode?: string | null;
  estimated_fare_cup?: number | null;
  final_fare_cup?: number | null;
  final_fare_trc?: number | null;
  discount_amount_cup?: number | null;
  tip_amount?: number | null;
  wallet_ratio?: number | null;
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
  is_split?: boolean | null;
}

/** The split rows the payment line reads (RideSplit). */
export type RidePaymentSplit = OwnPaymentSplit;

const BEFORE: ReadonlySet<string> = new Set([
  'searching',
  'accepted',
  'driver_en_route',
  'arrived_at_pickup',
  'in_progress',
]);

/** The payment line's phase for a ride status, or null for a status it does not cover. */
export function ridePaymentPhase(status: string | null | undefined): RidePaymentPhase | null {
  if (!status) return null;
  if (BEFORE.has(status)) return 'before';
  if (status === 'arrived_at_destination') return 'arrived';
  if (status === 'completed' || status === 'disputed') return 'closed';
  return null;
}

const KINDS: ReadonlySet<string> = new Set(['cash', 'tricicoin', 'mixed', 'corporate']);

const NONE = confirmedFigure(0);

/**
 * A company's shipment: what the company was charged is not known (the header says why). Its price is,
 * so a screen that says "Total cobrado" says "Total del viaje" for it.
 */
export function isCompanyChargeUnknown(ride: { payment_method?: string | null; ride_mode?: string | null }): boolean {
  return ride.payment_method === 'corporate' && ride.ride_mode === 'cargo';
}

/**
 * The requester's own part of a TriciCoin ride that was not charged yet: the fare less the part of
 * each invitee who accepted. The payment line, "Tu parte estimada" and the invite sheet all say this
 * one. `splits` are the rows that were read, null while they were not; the accepted ones lead over
 * `is_split`, which comes with the ride and can be older.
 */
export function requesterShareFigure(
  ride: Pick<RidePaymentInput, 'is_split' | 'estimated_fare_cup' | 'final_fare_cup' | 'discount_amount_cup'>,
  splits: ReadonlyArray<Pick<RidePaymentSplit, 'share_pct' | 'accepted_at' | 'payment_status'>> | null,
): MoneyFigure {
  if (splits == null && ride.is_split === true) return UNKNOWN_FIGURE;
  return estimatedFigure(requesterShareTrc(riderExpectedFareCup(ride), (splits ?? []).filter(isChargedSplit)));
}

/**
 * What the rider pays for this ride, how, and what is known of it, or null when
 * the line has nothing true to say (a canceled ride, an unknown method, no fare).
 *
 * `splits` are the ride's fare splits (only a TriciCoin ride has them): the
 * rider then pays their own part, as the server charges it. Null while they have not been read.
 */
export function ridePaymentView(
  ride: RidePaymentInput,
  splits: ReadonlyArray<RidePaymentSplit> | null = [],
): RidePaymentView | null {
  const phase = ridePaymentPhase(ride.status);
  const method = ride.payment_method ?? '';
  if (!phase || !KINDS.has(method)) return null;
  // Closed and never charged: support can move a ride in progress to disputed (00098), and a dispute
  // settled without a charge leaves it completed, with no final fare and no completed_at (00187).
  if (phase === 'closed' && ride.final_fare_cup == null && (ride.status === 'disputed' || !ride.completed_at)) return null;
  const fixed = phase === 'closed' && ride.final_fare_cup != null;
  // A discount can take the whole fare: the rider still has a method, and the wait can add to that 0.
  if (!fixed && !(Number(ride.estimated_fare_cup) > 0)) return null;
  // 1 TriciCoin = 1 CUP. Never a *_trc field: on rides completed before 00379 it holds USD cents (TG-102).
  const fareCup = riderExpectedFareCup(ride);
  const view = (kind: RidePaymentKind, figures: Partial<Pick<RidePaymentView, 'cash' | 'wallet' | 'company' | 'tip'>>): RidePaymentView =>
    ({ phase, kind, fixed, cash: NONE, wallet: NONE, company: NONE, tip: NONE, ...figures });

  if (fixed) {
    // add_tip always takes the tip from the rider's balance (customer_cash), never
    // in cash nor from the company: it is apart from the fare on those rides.
    const tip = confirmedFigure(ride.tip_amount ?? 0);
    if (method === 'corporate') return view('corporate', { company: isCompanyChargeUnknown(ride) ? UNKNOWN_FIGURE : confirmedFigure(fareCup), tip });
    // Nobody shares a cash ride: "Ya terminé" (00697) can close in cash one with an invite nobody accepted.
    if (method === 'cash') return view('cash', { cash: confirmedFigure(fareCup), tip });
    const own = requesterOwnPayment(ride, splits);
    if (!own) return view(method as RidePaymentKind, { cash: UNKNOWN_FIGURE, wallet: UNKNOWN_FIGURE });
    // With an invitee the ride can be mixed for the invitee's cash alone: shownRidePaymentKind says the rider's own.
    return view(method as RidePaymentKind, { cash: confirmedFigure(own.cashCup), wallet: confirmedFigure(own.walletCup) });
  }

  if (method === 'corporate') return view('corporate', { company: estimatedFigure(fareCup) });
  if (method === 'cash') return view('cash', { cash: estimatedFigure(fareCup) });
  if (method === 'mixed') {
    // complete_ride_and_pay: wallet = ROUND(fare × wallet_ratio), the rest in cash.
    const ratio = Math.min(Math.max(Number(ride.wallet_ratio) || 0, 0), 1);
    const wallet = roundLikeServer(fareCup * ratio);
    return view('mixed', { cash: estimatedFigure(fareCup - wallet), wallet: estimatedFigure(wallet) });
  }
  return view('tricicoin', { wallet: requesterShareFigure(ride, splits) });
}

/** One sentence of the payment line: a `rider` namespace key and its values. */
export interface RidePaymentText {
  key: string;
  values?: Record<string, string>;
}

/** A mixed ride with nothing on one side reads as the other method; with both still at 0, as mixed. */
export function shownRidePaymentKind(view: RidePaymentView): RidePaymentKind {
  if (view.kind !== 'mixed' || (!view.fixed && view.cash.cup === 0 && view.wallet.cup === 0)) return view.kind;
  if (view.cash.cup === 0) return 'tricicoin';
  if (view.wallet.cup === 0) return 'cash';
  return 'mixed';
}

/**
 * What the line says: one main sentence and its notes, as `rider` keys (TG-109). Null when the
 * amount is not known: the line is not said, except that the company pays, which is true without one.
 *
 * Before completion every figure carries "~" and a note that it is an estimate.
 * At the destination a passenger ride says what to hand over ("Paga ~1,544 CUP
 * en efectivo"); a delivery, or a ride for another person, keeps the neutral
 * wording, because who reads it is usually not in the car. Once closed the line says only what the server
 * recorded: the amount and the method, never that the cash changed hands.
 */
export function ridePaymentTexts(
  view: RidePaymentView,
  readerNotAboard: boolean,
): { main: RidePaymentText; notes: RidePaymentText[] } | null {
  const kind = shownRidePaymentKind(view);
  const cash = sayFigure(view.cash, formatCUP);
  const wallet = sayFigure(view.wallet, formatTRC);
  const amount = kind === 'cash' ? cash : kind === 'tricicoin' ? wallet : sayFigure(view.company, formatCUP);
  const tip = view.tip.cup ? sayFigure(view.tip, formatTRC) : null;
  const tipNote: RidePaymentText[] = tip ? [{ key: 'ride_payment.note_tip_wallet', values: { amount: tip } }] : [];
  if (kind === 'corporate' && amount == null) return { main: { key: 'ride_payment.closed_corporate_no_amount' }, notes: tipNote };
  if (kind === 'mixed' ? cash == null || wallet == null : amount == null) return null;
  const values: Record<string, string> = kind === 'mixed' ? { cash: cash!, wallet: wallet! } : { amount: amount! };

  if (view.fixed) return { main: { key: `ride_payment.closed_${kind}`, values }, notes: tipNote };

  const imperative = view.phase !== 'before' && !readerNotAboard;
  const main: RidePaymentText = { key: `ride_payment.${imperative ? 'arrived' : 'before'}_${kind}`, values };
  const notes: RidePaymentText[] = [];
  if (imperative && kind === 'mixed') notes.push({ key: 'ride_payment.note_mixed_wallet', values: { wallet: wallet! } });
  if (kind === 'tricicoin' || kind === 'mixed') notes.push({ key: 'ride_payment.note_wallet_short' });
  notes.push({
    key:
      view.phase === 'before'
        ? 'ride_payment.note_estimate'
        : view.phase === 'arrived'
          ? 'ride_payment.note_estimate_end'
          : 'ride_payment.note_estimate_closed',
  });
  return { main, notes };
}
