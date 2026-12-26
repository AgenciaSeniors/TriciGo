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
// So every figure before completion is an estimate, and the screens say so.
//
// The rider app (RidePaymentLine) and the web ride page say it with the same
// rule and the same texts (`rider:ride_payment.*`).
// ============================================================

import { completedSplitBreakdown, isChargedSplit, splitAmountTrc } from './fareSplit';
import {
  riderChargedTotal,
  riderExpectedFareCup,
} from './farePresentation';
import { formatCUP, formatTRC } from './currency';
import { roundLikeServer } from './serverRounding';

/** Where the ride is, for the payment line: before the destination, at it, or closed. */
export type RidePaymentPhase = 'before' | 'arrived' | 'closed';

/** How the rider pays: in cash, from the TriciCoin balance, both, or the company pays. */
export type RidePaymentKind = 'cash' | 'tricicoin' | 'mixed' | 'corporate';

export interface RidePaymentView {
  phase: RidePaymentPhase;
  kind: RidePaymentKind;
  /** True only once the server fixed the amounts (final_fare_cup on a closed ride). */
  fixed: boolean;
  /** What the rider hands the driver in cash, in CUP. */
  cashCup: number;
  /** What comes off the rider's TriciCoin balance (1 TriciCoin = 1 CUP). */
  walletTrc: number;
  /** What the company pays, in CUP. */
  companyCup: number;
  /**
   * A tip add_tip took from the balance (it always debits customer_cash), when
   * it is not already in walletTrc: on a closed cash or company ride.
   */
  tipTrc: number;
}

/** The ride columns the payment line reads. Loose, so tests and partial rows fit. */
export interface RidePaymentInput {
  status: string;
  /** Written with final_fare_cup when the server charges the ride. */
  completed_at?: string | null;
  payment_method?: string | null;
  estimated_fare_cup?: number | null;
  estimated_fare_trc?: number | null;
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
export interface RidePaymentSplit {
  id: string;
  share_pct: number | string;
  amount_trc?: number | null;
  payment_status?: string | null;
  accepted_at?: string | null;
}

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

function whole(n: number | null | undefined): number {
  const value = Number(n);
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

/**
 * What the rider pays for this ride, how, and whether it is final, or null when
 * the line has nothing true to say (a canceled ride, an unknown method, no fare).
 *
 * `splits` are the ride's fare splits (only a TriciCoin ride has them): the
 * rider then pays their own part, as the server charges it.
 */
export function ridePaymentView(
  ride: RidePaymentInput,
  splits: ReadonlyArray<RidePaymentSplit> = [],
): RidePaymentView | null {
  const phase = ridePaymentPhase(ride.status);
  const method = ride.payment_method ?? '';
  if (!phase || !KINDS.has(method)) return null;
  // Closed and never charged: support can move a ride in progress to disputed (00098), and a dispute
  // settled without a charge leaves it completed, with no final fare and no completed_at (00187).
  if (phase === 'closed' && ride.final_fare_cup == null && (ride.status === 'disputed' || !ride.completed_at)) return null;
  const fixed = phase === 'closed' && ride.final_fare_cup != null;
  const view = (kind: RidePaymentKind, cashCup: number, walletTrc: number, companyCup = 0, tipTrc = 0): RidePaymentView => ({
    phase,
    kind,
    fixed,
    cashCup: whole(cashCup),
    walletTrc: whole(walletTrc),
    companyCup: whole(companyCup),
    tipTrc: whole(tipTrc),
  });
  const fareCup = riderExpectedFareCup(ride);
  // 1 TriciCoin = 1 CUP. Never a *_trc field: on rides completed before 00379 it holds USD cents (TG-102).
  const fareTrc = fareCup;
  // A discount can take the whole fare: the rider still has a method, and the wait can add to that 0.
  if (!fixed && whole(ride.estimated_fare_cup) <= 0) return null;

  // add_tip always takes the tip from the rider's balance (customer_cash), never
  // in cash nor from the company: it is apart from the fare on those rides.
  const tip = fixed ? whole(ride.tip_amount) : 0;
  if (method === 'corporate') return view('corporate', 0, 0, fareCup, tip);

  // An invite nobody accepted is not a part of the fare: "Ya terminé" (00697) can close such a ride
  // in cash, and its rows may still be the ones read before.
  const split = ride.is_split === true && splits.some(isChargedSplit);
  if (fixed && split) {
    // As RideCompleteView's split card: the rider's own part, wallet and cash.
    const { requester } = completedSplitBreakdown(fareTrc, ride.tip_amount ?? 0, splits, ride);
    const kind: RidePaymentKind =
      requester.cashTrc > 0 ? (requester.walletTrc > 0 ? 'mixed' : 'cash') : 'tricicoin';
    return view(kind, requester.cashTrc, requester.walletTrc);
  }

  if (fixed) {
    if (method === 'cash') return view('cash', fareCup, 0, 0, tip);
    if (method === 'mixed') {
      // add_tip takes the tip from the wallet, so it is on the wallet's side.
      return view('mixed', ride.cash_amount_cup ?? 0, whole(ride.wallet_amount_cup) + whole(ride.tip_amount));
    }
    return view('tricicoin', 0, riderChargedTotal(ride));
  }

  if (method === 'cash') return view('cash', fareCup, 0);
  if (method === 'mixed') {
    // complete_ride_and_pay: wallet = ROUND(fare × wallet_ratio), the rest in cash.
    const ratio = Math.min(Math.max(Number(ride.wallet_ratio) || 0, 0), 1);
    const wallet = roundLikeServer(fareTrc * ratio);
    return view('mixed', fareTrc - wallet, wallet);
  }
  // TriciCoin. With invitees who accepted, the rider pays the fare minus their parts.
  const invitees = split
    ? splits.filter(isChargedSplit).reduce((sum, s) => sum + splitAmountTrc(whole(fareTrc), s.share_pct), 0)
    : 0;
  return view('tricicoin', 0, Math.max(whole(fareTrc) - invitees, 0));
}

/** One sentence of the payment line: a `rider` namespace key and its values. */
export interface RidePaymentText {
  key: string;
  values?: Record<string, string>;
}

/** A mixed ride with nothing on one side reads as the other method; with both still at 0, as mixed. */
export function shownRidePaymentKind(view: RidePaymentView): RidePaymentKind {
  if (view.kind !== 'mixed' || (!view.fixed && view.cashCup === 0 && view.walletTrc === 0)) return view.kind;
  if (view.cashCup === 0) return 'tricicoin';
  if (view.walletTrc === 0) return 'cash';
  return 'mixed';
}

/**
 * What the line says: one main sentence and its notes, as `rider` keys (TG-109).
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
): { main: RidePaymentText; notes: RidePaymentText[] } {
  const kind = shownRidePaymentKind(view);
  const cash = formatCUP(view.cashCup);
  const wallet = formatTRC(view.walletTrc);
  const amount = kind === 'cash' ? cash : kind === 'tricicoin' ? wallet : formatCUP(view.companyCup);
  const values: Record<string, string> = kind === 'mixed' ? { cash, wallet } : { amount };

  if (view.fixed) {
    const notes: RidePaymentText[] = view.tipTrc > 0
      ? [{ key: 'ride_payment.note_tip_wallet', values: { amount: formatTRC(view.tipTrc) } }]
      : [];
    return { main: { key: `ride_payment.closed_${kind}`, values }, notes };
  }

  const imperative = view.phase !== 'before' && !readerNotAboard;
  const main: RidePaymentText = { key: `ride_payment.${imperative ? 'arrived' : 'before'}_${kind}`, values };
  const notes: RidePaymentText[] = [];
  if (imperative && kind === 'mixed') notes.push({ key: 'ride_payment.note_mixed_wallet', values: { wallet } });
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
