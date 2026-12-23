/**
 * Ledger display helpers.
 */

import type { WalletMovement, WalletMovementKind, WalletMovementFilter } from '@tricigo/types';

export interface LedgerEntryAmount {
  account_id?: string | null;
  amount: number;
}

/**
 * Net signed amount a single ledger transaction has on ONE wallet account.
 *
 * A ledger transaction can touch the same account more than once (a mixed-ride
 * payment credits the wallet portion AND debits the platform commission in one
 * transaction) or span several accounts (a tip debits the rider and credits the
 * driver). The wallet UI used to read `entries[0].amount` blindly, which showed
 * the wrong row/sign — e.g. a tip the driver RECEIVED rendered as a negative
 * "Ajuste −778" (the rider's debit entry), and a mixed ride showed "+0" (the
 * wallet portion) while hiding the commission. Summing only the entries that
 * belong to `accountId` gives the true net effect on that account.
 *
 * Falls back to the first entry's amount when `accountId` is unknown or no entry
 * matches it — single-account transactions are unaffected.
 */
export function signedLedgerAmountForAccount(
  entries: LedgerEntryAmount[] | undefined | null,
  accountId: string | undefined | null,
): number {
  const list = entries ?? [];
  if (accountId) {
    const mine = list.filter((e) => e.account_id === accountId);
    if (mine.length > 0) {
      return mine.reduce((sum, e) => sum + (e.amount ?? 0), 0);
    }
  }
  return list[0]?.amount ?? 0;
}

/**
 * Semantic category of a wallet transaction, decoupled from the raw
 * `ledger_entry_type` enum. The wallet history surfaces (client, driver, web)
 * each kept their own type→label/icon maps, which drifted and got direction
 * wrong: a GIFT is stored as one `transfer_out` transaction for BOTH parties,
 * so the recipient (a credit) was mislabelled "Transferencia enviada"; TIPS
 * post as `adjustment` + `reference_type='tip'` and were shown as "Ajuste".
 * Centralising the classification here keeps every surface in sync.
 */
export type WalletTxnKind =
  | 'recharge' | 'ride' | 'commission' | 'gift' | 'tip'
  | 'penalty' | 'bonus' | 'refund' | 'adjustment' | 'transfer'
  | 'insurance' | 'fx';

/** Minimal shape of a ledger transaction needed to classify it. */
export interface ClassifiableTxn {
  type: string;
  reference_type?: string | null;
  metadata?: Record<string, unknown> | null;
  ledger_entries?: LedgerEntryAmount[] | null;
}

export interface WalletTxnView {
  /** Net signed effect on the viewer's account (see signedLedgerAmountForAccount). */
  signedAmount: number;
  isCredit: boolean;
  isZero: boolean;
  kind: WalletTxnKind;
  /** From the viewer's perspective: money in (credit), out (debit), or neutral (zero). */
  direction: 'in' | 'out' | 'neutral';
}

/**
 * Classify a ledger transaction from the perspective of ONE account.
 *
 * `direction`/`isCredit` come from the net amount on that account — so the same
 * `transfer_out` gift reads as 'in' for the recipient and 'out' for the sender.
 * Detection order matters (reference_type beats type for tips/gifts/penalties).
 */
export function classifyWalletTxn(
  tx: ClassifiableTxn,
  accountId: string | undefined | null,
): WalletTxnView {
  const signedAmount = signedLedgerAmountForAccount(tx.ledger_entries, accountId);
  const isZero = signedAmount === 0;
  const isCredit = signedAmount > 0;
  const direction: WalletTxnView['direction'] = isZero ? 'neutral' : isCredit ? 'in' : 'out';

  const ref = tx.reference_type ?? null;
  const metaKind =
    tx.metadata && typeof tx.metadata === 'object'
      ? (tx.metadata as Record<string, unknown>).kind
      : undefined;
  const type = tx.type;

  let kind: WalletTxnKind;
  if (ref === 'tip') {
    kind = 'tip';
  } else if (
    type === 'transfer_in' ||
    type === 'transfer_out' ||
    ref === 'wallet_transfer' ||
    metaKind === 'gift'
  ) {
    kind = 'gift';
  } else if (ref === 'cancellation_penalty') {
    kind = 'penalty';
  } else if (type === 'recharge') {
    kind = 'recharge';
  } else if (
    type === 'ride_payment' ||
    type === 'ride_hold' ||
    type === 'ride_hold_release' ||
    type === 'redemption'
  ) {
    kind = 'ride';
  } else if (type === 'commission') {
    kind = 'commission';
  } else if (type === 'promo_credit' || ref === 'referral') {
    kind = 'bonus';
  } else if (type === 'insurance_premium') {
    // Real live type (mig 00398) — fell through to 'transfer', which the web
    // labelled "Regalo enviado". The trip-insurance premium is its own thing.
    kind = 'insurance';
  } else if (type === 'refund') {
    // NETOPIA recharge refunds post with type='refund' (mig 00398) — they
    // also fell through to 'transfer'/"Regalo recibido".
    kind = 'refund';
  } else if (type === 'fx_revaluation') {
    // USD-anchored wallet daily revaluation (migs 00442-00444). A double-entry
    // txn on the user wallet (+/- delta) vs platform_fx_reserve. Fell through to
    // 'transfer' and was shown as "Regalo" — it is an exchange-rate adjustment.
    kind = 'fx';
  } else if (type === 'quota_purchase' || type === 'quota_deduction') {
    kind = 'adjustment';
  } else if (type === 'adjustment') {
    kind = isCredit ? 'refund' : 'adjustment';
  } else {
    kind = 'transfer';
  }

  return { signedAmount, isCredit, isZero, kind, direction };
}

/**
 * Shared Ionicons glyph name for a classified transaction (client + driver use
 * Ionicons; web renders no icon). Direction-aware for gifts/transfers so a
 * received gift shows an incoming arrow.
 */
export function walletTxnIcon(view: Pick<WalletTxnView, 'kind' | 'direction'>): string {
  switch (view.kind) {
    case 'recharge':
      return 'add-circle';
    case 'ride':
      return 'car';
    case 'commission':
      return 'trending-down';
    case 'gift':
    case 'transfer':
      return view.direction === 'in' ? 'arrow-down' : 'arrow-up';
    case 'tip':
      return 'heart';
    case 'penalty':
      return 'remove-circle';
    case 'bonus':
      return 'gift';
    case 'refund':
      return 'refresh';
    case 'insurance':
      return 'shield-checkmark';
    case 'fx':
      return 'swap-vertical';
    case 'adjustment':
    default:
      return 'swap-horizontal';
  }
}

// ──────────────────────────────────────────────
// TG-122: the server's movement kinds (00778)
// ──────────────────────────────────────────────

/**
 * Kind of one movement as `get_my_wallet_movements` (00778) returns it. The server classifies
 * with `_wallet_movement_kind`; this mirror classifies rows read through the older 00729 reader
 * and keeps both in step (supabase/tests/00778/kinds.psv is read by both test suites).
 */
export type { WalletMovementKind, WalletMovementFilter };

/** The history filters, in screen order. "all" shows every nonzero movement. */
export const WALLET_MOVEMENT_FILTERS: readonly WalletMovementFilter[] = ['all', 'rides', 'recharges', 'gifts', 'bonuses', 'adjustments'];

/** Mirror of 00778 `_wallet_movement_kind`. Verified gifts and gift reversals come first. */
export function classifyWalletMovement(
  type: string,
  referenceType: string | null | undefined,
  metaKind: string | null | undefined,
): WalletMovementKind {
  if (metaKind === 'gift_reversal') return 'gift_reversal';
  if (metaKind === 'gift') return 'gift';
  if (referenceType === 'tip') return 'tip';
  if (referenceType === 'cancellation_penalty') return 'penalty';
  if (type === 'recharge' || type === 'quota_recharge') return 'recharge';
  if (type === 'ride_payment' || type === 'ride_hold' || type === 'ride_hold_release' || type === 'redemption') return 'ride';
  if (type === 'commission') return 'commission';
  if (type === 'promo_credit' || referenceType === 'referral') return 'bonus';
  if (type === 'insurance_premium') return 'insurance';
  if (type === 'refund') return 'refund';
  if (type === 'fx_revaluation') return 'fx';
  if (type === 'adjustment' || type === 'quota_purchase' || type === 'quota_deduction') return 'adjustment';
  if (type === 'transfer_in' || type === 'transfer_out') return 'transfer';
  return 'other';
}

/** Mirror of 00778 `_wallet_movement_group`: the filter that shows a kind besides "all". */
export function walletMovementGroup(kind: WalletMovementKind): Exclude<WalletMovementFilter, 'all'> | null {
  switch (kind) {
    case 'ride': return 'rides';
    case 'recharge': return 'recharges';
    case 'gift':
    case 'gift_reversal': return 'gifts';
    case 'bonus': return 'bonuses';
    case 'adjustment':
    case 'fx': return 'adjustments';
    default: return null;
  }
}

export function movementMatchesFilter(kind: WalletMovementKind, filter: WalletMovementFilter): boolean {
  return filter === 'all' || walletMovementGroup(kind) === filter;
}

/** A note of the history is cut at this many lines, on every screen. */
export const MOVEMENT_NOTE_LINES = 3;

/** The same words with the phone's large text: a line fits half as many letters at 200 %, the most the apps draw. */
export const movementNoteLines = (fontScale: number) => Math.ceil(MOVEMENT_NOTE_LINES * Math.min(2, Math.max(1, fontScale || 1)));

// Characters that show nothing: they turn the direction of a text around, or split a word unseen.
const HIDDEN = /[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
// These join letters and emoji ("👨‍👩‍👧"), so they stay in a text, but alone they show nothing.
const JOINERS = /[\u200c\u200d\ufe0e\ufe0f]/g;

/** Only the words: lower case, no accents, no punctuation. */
const onlyWords = (value: string) => normalizePersonName(value).replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * What the server writes only to say the kind of the movement, in Spanish: the title already says it,
 * in the language of the person.
 */
const SAYS_ONLY_THE_KIND: ReadonlySet<string> = new Set([
  'Ajuste por tipo de cambio (ancla USD)', // revalue_anchored_wallets (00458)
  'Reversión de regalo', // admin_reverse_gift (00468)
  'Penalización por cancelación de viaje', // apply_cancellation_penalty (00177)
  'Transferencia P2P', // transfer_wallet_p2p (00211)
].map(onlyWords));

/**
 * The second line of a movement in the history, under its title: the note of a gift, or the text the
 * server stores with the movement (00820; a gift from the team has only that one). Null when there is
 * none, or when it only repeats `title`.
 *
 * People write some of these texts: show it as plain text (never as HTML, never as a link), cut at
 * MOVEMENT_NOTE_LINES. It comes back in one line and without hidden characters: some turn the
 * direction of the text around, which could move the amount next to it.
 */
export function movementNote(
  movement: Pick<WalletMovement, 'kind' | 'gift_note' | 'description'>,
  title: string,
): string | null {
  const stored = movement.gift_note ?? movement.description;
  const note = (stored ?? '').replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  if (!note.replace(JOINERS, '').trim()) return null;
  if (movement.kind === 'gift') return note;
  const words = onlyWords(note);
  if (words && (SAYS_ONLY_THE_KIND.has(words) || ` ${onlyWords(title)} `.includes(` ${words} `))) return null;
  return note;
}

/** The sender name notifications fall back to (00468); it says nothing about who sent. */
const PLACEHOLDER_NAMES = new Set(['alguien']);

/** Lower case, no accents, single spaces. */
export function normalizePersonName(name: string | null | undefined): string {
  return (name ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// TG-122: no flag by amount. Eduardo, 2026-12-18: the launch gifts were 10,000 CUP, so a large
// amount says nothing on its own.
export type GiftReviewReason = 'same_name';

/**
 * Review flags for an ORIGINAL peer gift in the panel. A flag only labels the row for a person to
 * look at: it never infers fraud, never blocks and never reverses anything. Reversals and gifts
 * from the platform get no flags; empty and placeholder names never match.
 */
export function giftReviewReasons(gift: {
  amount: number;
  senderName: string | null | undefined;
  recipientName: string | null | undefined;
  isReversal?: boolean;
  fromPlatform?: boolean;
}): GiftReviewReason[] {
  if (gift.isReversal || gift.fromPlatform) return [];
  const reasons: GiftReviewReason[] = [];
  const from = normalizePersonName(gift.senderName);
  const to = normalizePersonName(gift.recipientName);
  if (from !== '' && from === to && !PLACEHOLDER_NAMES.has(from)) reasons.push('same_name');
  return reasons;
}

// ──────────────────────────────────────────────
// Gift idempotency (00518)
// ──────────────────────────────────────────────

/**
 * Fresh idempotency key for ONE gift attempt.
 *
 * Hold the returned value for as long as the attempt lasts and pass the SAME
 * one when retrying: `walletService.sendGift` has no abort signal, so a
 * stalled request only errors after the fetch default — tens of seconds —
 * and the RPC may well have committed already. Replaying with the same key
 * returns the original transfer instead of debiting a second time.
 *
 * Generate a NEW key whenever the recipient, amount or note changes. Reusing
 * a key across edited inputs would replay the earlier gift and silently
 * ignore the correction — a retry that sends the wrong amount is worse than
 * the double debit this exists to prevent.
 *
 * Mirrors the uuid approach already used by the device-id helpers: prefer
 * `crypto.randomUUID`, fall back to RFC 4122 v4 by hand, because Hermes does
 * not ship `randomUUID` and the repo carries no uuid dependency.
 */
export function newGiftIdempotencyKey(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const uuid = c?.randomUUID
    ? c.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
        const r = (Math.random() * 16) | 0;
        const v = ch === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
      });
  return `gift:${uuid}`;
}
