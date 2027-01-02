/**
 * Fare split shares, as the server computes them.
 *
 * Since migration 00613, when the requester invites someone,
 * tg_ride_splits_guard ignores the share the app sends: the new invitee gets
 * floor(100 / n) % with 2 decimals, n = the requester + everyone already
 * invited + the new invitee, and every other share above that is lowered to
 * it. Shares never go up, so after a withdrawn invite the requester pays the
 * freed part. complete_ride_and_pay charges each accepted split
 * ROUND(fare × share / 100); the requester pays the rest, including the part
 * of any invite left unanswered.
 */

import { chargedMixed, riderChargedTotal, riderExpectedFareTrc } from './farePresentation';

/** The share (%) each invitee gets when `participants` people split, requester included. */
export function equalSplitSharePct(participants: number): number {
  if (!Number.isFinite(participants) || participants < 1) return 100;
  return Math.floor(10000 / Math.floor(participants)) / 100;
}

/** What a split of `sharePct` % costs, rounded half up like Postgres ROUND(fare * share / 100). */
export function splitAmountTrc(fareTrc: number, sharePct: number | string): number {
  const fare = Math.max(0, Math.round(fareTrc));
  // In hundredths of a percent the product is an exact integer: no float drift.
  const hundredths = Math.round(Number(sharePct) * 100);
  if (!Number.isFinite(hundredths) || hundredths <= 0) return 0;
  return Math.floor((fare * hundredths + 5000) / 10000);
}

/**
 * An invite the server charges: complete_ride_and_pay reads only accepted
 * splits, and one nobody answered is dropped when the ride ends, its part
 * staying with the requester (00616). Every screen that says "Tu parte" counts
 * only these, so the figure is what the requester will pay (TG-109).
 */
export function isChargedSplit(split: { accepted_at?: string | null; payment_status?: string | null }): boolean {
  return split.accepted_at != null || split.payment_status === 'paid';
}

/** The invite-card fields that can tell what the guest pays. */
export interface InviteeFareInput {
  estimated_fare_trc: number | null;
  estimated_fare_cup?: number | null;
  /** Absent when the server sent only the gross estimate. */
  discount_amount_cup?: number | null;
}

/**
 * What the guest of an invite pays, or null when the card cannot know it.
 *
 * complete_ride_and_pay takes the discount off the fare before it splits it
 * (00537), so the amount comes only from a net estimate:
 * ROUND((estimate − discount) × share / 100). get_my_split_invites (00616)
 * returns just the gross estimate; from it alone this gives null, because
 * the gross amount is more than the guest pays on any ride with a promo.
 */
export function inviteeShareTrc(
  ride: InviteeFareInput | null | undefined,
  sharePct: number | string,
): number | null {
  if (!ride || ride.discount_amount_cup == null) return null;
  // No estimate yet is unknown; a discount that takes a known estimate to 0 is a known 0.
  if (ride.estimated_fare_trc == null || ride.estimated_fare_trc <= 0) return null;
  const fareTrc = riderExpectedFareTrc(ride);
  return fareTrc == null ? null : splitAmountTrc(fareTrc, sharePct);
}

/** What the requester pays: the fare minus every invitee's part, counting pending invites as accepted. */
export function requesterShareTrc(
  fareTrc: number,
  splits: ReadonlyArray<{ share_pct: number | string }>,
): number {
  const fare = Math.max(0, Math.round(fareTrc));
  const invitees = splits.reduce((sum, s) => sum + splitAmountTrc(fare, s.share_pct), 0);
  return Math.max(0, fare - invitees);
}

/**
 * Ride statuses in which the requester can invite someone: the split_insert
 * policy (00031) lets the requester insert an invite only before pickup.
 */
const SPLIT_INVITE_STATUSES: ReadonlySet<string> = new Set([
  'searching',
  'accepted',
  'driver_en_route',
  'arrived_at_pickup',
]);

/**
 * Whether the ride screen offers "Dividir tarifa": a TriciCoin ride before
 * pickup. split_insert refuses the invite once the trip starts; it does not
 * check the payment method, but rideService.createSplitInvite rejects a cash,
 * mixed or corporate ride, and only a TriciCoin ride charges invitees.
 */
export function canInviteToSplit(
  ride: { payment_method?: string | null; status?: string | null; requester_rides_along?: boolean } | null | undefined,
): boolean {
  if (!ride) return false;
  return ride.requester_rides_along !== false && ride.payment_method === 'tricicoin' && SPLIT_INVITE_STATUSES.has(ride.status ?? '');
}

/**
 * Ride statuses in which withdraw_split_invite (00620) lets the requester
 * withdraw an invite: before pickup. Afterwards it answers `too_late`.
 */
const SPLIT_WITHDRAW_STATUSES: ReadonlySet<string> = new Set([
  'searching',
  'accepted',
  'driver_en_route',
  'arrived_at_pickup',
]);

/**
 * Whether the requester's screen offers "Quitar" for a split, by the rule of
 * withdraw_split_invite (00620): the ride has not started (otherwise
 * `too_late`) and the split is neither paid nor being charged (otherwise
 * `kept`). An accepted invite can still be withdrawn before pickup.
 */
export function canWithdrawSplit(
  rideStatus: string | null | undefined,
  split: { paid_at?: string | null; payment_status?: string | null },
): boolean {
  if (!SPLIT_WITHDRAW_STATUSES.has(rideStatus ?? '')) return false;
  return !split.paid_at && split.payment_status === 'pending';
}

/**
 * How an invitee's part of a completed ride was paid:
 * - `paid`: the wallet paid the whole part;
 * - `cash`: the wallet held nothing, the whole part went to cash;
 * - `partly_cash`: the wallet paid what it held and the rest went to cash;
 * - `accepted`: accepted, but the screen has not seen the charge yet.
 */
export type CompletedSplitStatus = 'paid' | 'cash' | 'partly_cash' | 'accepted';

export interface CompletedSplitParticipant {
  id: string;
  /** ROUND(fare × share / 100): the part the server assigned the invitee. */
  expectedTrc: number;
  /** What the invitee's wallet paid (amount_trc). */
  walletTrc: number;
  /** What was left to cash because the wallet could not cover it. */
  cashTrc: number;
  status: CompletedSplitStatus;
}

export interface CompletedSplitBreakdown {
  /** "Tú": the fare minus the accepted invitees' parts, plus the tip. */
  requesterTrc: number;
  /** How "Tú" was paid: walletTrc + cashTrc = requesterTrc. */
  requester: { walletTrc: number; cashTrc: number; status: Exclude<CompletedSplitStatus, 'accepted'> };
  participants: CompletedSplitParticipant[];
}

/**
 * The split card of a completed ride, as complete_ride_and_pay charged it.
 *
 * The server charges each accepted invite ROUND(fare × share / 100) from the
 * invitee's wallet, up to what the wallet holds; the rest goes to cash and the
 * split is still marked paid, with amount_trc = what the wallet paid (00637).
 * The requester pays the fare minus the accepted invitees' full parts (their
 * cash parts are not moved onto the requester), and the tip alone (add_tip).
 * An invite nobody answered is not charged: its part is in the requester's.
 *
 * The requester's own wallet is capped the same way, and the ride's
 * cash_amount_cup adds up every payer's cash part (1 TRC = 1 CUP since 00379),
 * so on a mixed ride the requester's cash is what is left after the
 * invitees'. While an invitee's charge is not on screen yet that cannot be
 * told apart, and the requester is shown as paid by wallet.
 *
 * `fareTrc` is the fare the server split (final_fare_trc), without the tip.
 */
export function completedSplitBreakdown(
  fareTrc: number,
  tipTrc: number,
  splits: ReadonlyArray<{
    id: string;
    share_pct: number | string;
    amount_trc?: number | null;
    payment_status?: string | null;
    accepted_at?: string | null;
  }>,
  ride?: { payment_method?: string | null; cash_amount_cup?: number | null } | null,
): CompletedSplitBreakdown {
  const fare = Math.max(0, Math.round(fareTrc));
  const accepted = splits.filter(isChargedSplit);
  const participants = accepted.map((s): CompletedSplitParticipant => {
    const expectedTrc = splitAmountTrc(fare, s.share_pct);
    if (s.payment_status !== 'paid' || s.amount_trc == null) {
      return { id: s.id, expectedTrc, walletTrc: 0, cashTrc: 0, status: 'accepted' };
    }
    const walletTrc = Math.min(Math.max(0, Math.round(s.amount_trc)), expectedTrc);
    const cashTrc = expectedTrc - walletTrc;
    const status: CompletedSplitStatus =
      cashTrc === 0 ? 'paid' : walletTrc === 0 ? 'cash' : 'partly_cash';
    return { id: s.id, expectedTrc, walletTrc, cashTrc, status };
  });
  const tip = Number.isFinite(tipTrc) ? Math.max(0, Math.round(tipTrc)) : 0;
  const share = requesterShareTrc(fare, accepted);
  let cashTrc = 0;
  if (ride?.payment_method === 'mixed' && participants.every((p) => p.status !== 'accepted')) {
    const rideCash = Math.max(0, Math.round(Number(ride.cash_amount_cup) || 0));
    const inviteesCash = participants.reduce((sum, p) => sum + p.cashTrc, 0);
    cashTrc = Math.min(Math.max(rideCash - inviteesCash, 0), share);
  }
  const walletTrc = share - cashTrc + tip;
  const status = cashTrc === 0 ? 'paid' : walletTrc === 0 ? 'cash' : 'partly_cash';
  return { requesterTrc: share + tip, requester: { walletTrc, cashTrc, status }, participants };
}


/** The ride columns that say how its requester paid. Loose, so tests and partial rows fit. */
export interface OwnPaymentRide {
  status: string;
  payment_method?: string | null;
  is_split?: boolean | null;
  final_fare_cup?: number | null;
  final_fare_trc?: number | null;
  tip_amount?: number | null;
  wallet_amount_cup?: number | null;
  cash_amount_cup?: number | null;
}

/** The split rows that say it (RideSplit). */
export interface OwnPaymentSplit {
  id: string;
  share_pct: number | string;
  amount_trc?: number | null;
  payment_status?: string | null;
  accepted_at?: string | null;
}

/**
 * What the requester of a charged TriciCoin or mixed ride paid from the wallet and in cash, never an
 * invitee's cash (TG-111). With no invitee left the ride's own figures are all the requester's.
 * Null while it is not known: the splits have not loaded, an invitee has not settled yet, or the two
 * parts of a mixed ride are not on the row (chargedMixed).
 *
 * The accepted rows that were read lead over `is_split`: the mark comes with the ride, which is read
 * apart and can be older (TG-109). It only says that there is something to read.
 */
export function requesterOwnPayment(
  ride: OwnPaymentRide,
  splits: readonly OwnPaymentSplit[] | null,
): { walletCup: number; cashCup: number } | null {
  if (ride.final_fare_cup == null) return null;
  if (splits == null ? ride.is_split === true : splits.some(isChargedSplit)) {
    const settled = splits && settledSplitFare(ride, splits);
    return settled ? { walletCup: settled.requester.walletTrc, cashCup: settled.requester.cashTrc } : null;
  }
  // A tip always comes out of the wallet (add_tip), as completedSplitBreakdown counts it.
  if (ride.payment_method === 'tricicoin') return { walletCup: riderChargedTotal(ride), cashCup: 0 };
  return chargedMixed(ride);
}

/** A settled split can replace the ride total with the requester's own share. */
export function settledSplitFare(ride: OwnPaymentRide, splits: readonly OwnPaymentSplit[]) {
  if (ride.status !== 'completed' && ride.status !== 'disputed') return null;
  if (ride.payment_method !== 'tricicoin' && ride.payment_method !== 'mixed') return null;
  if (ride.final_fare_cup == null) return null;
  // Whose the cash is comes from the ride's cash part: while it is not there, nobody's is known.
  if (ride.payment_method === 'mixed' && !chargedMixed(ride)) return null;
  const fare = ride.final_fare_trc ?? ride.final_fare_cup;

  const breakdown = completedSplitBreakdown(fare, ride.tip_amount ?? 0, splits, ride);
  return breakdown.participants.length > 0 && breakdown.participants.every((p) => p.status !== 'accepted')
    ? breakdown
    : null;
}
