// ============================================================
// TriciGo — why NETOPIA did not approve a payment, for the person
//
// NETOPIA says it in English ("Invalid CVV"). Here each message it is known to
// send has its words in the language of the app. Anything else says only that
// the payment was not approved: what is kept there can also be a page of HTML
// or an error of ours, and nobody can use either.
//
// The words never say that the card was not charged: NETOPIA can confirm a
// payment after a first refusal (2026-05-23, 20 seconds later). Where that can
// still happen, the screen adds `wallet.before_paying_again`.
//
// The push of a failed recharge has its own copy, in Spanish, for the same
// messages: supabase/functions/_shared/netopia-errors.ts (Deno does not import
// this package). A test compares the two lists.
// ============================================================

/** NETOPIA's message, and the words for it in common.json. */
export const NETOPIA_ERROR_KEYS: Record<string, string> = {
  'Invalid CVV': 'common:payment_refused.cvv',
  'Insufficient funds': 'common:payment_refused.funds',
  'Card declined': 'common:payment_refused.bank',
  'Transaction declined': 'common:payment_refused.bank',
  'Do not honor': 'common:payment_refused.bank',
  'Expired card': 'common:payment_refused.expired',
  // Seen in production (provider_error_code 17).
  'Invalid card number': 'common:payment_refused.card_number',
  '3DS authentication failed': 'common:payment_refused.bank_check',
  'Authentication timeout': 'common:payment_refused.bank_check_late',
  'Restricted card': 'common:payment_refused.restricted',
  'Exceeds withdrawal limit': 'common:payment_refused.card_limit',
  'Limit exceeded': 'common:payment_refused.card_limit',
  'Incorrect cardholder name': 'common:payment_refused.name',
};

/** Why the payment was refused, in one sentence. */
export function translateNetopiaError(raw: string | null | undefined, t: (key: string) => string): string {
  return t(NETOPIA_ERROR_KEYS[raw?.trim() ?? ''] ?? 'common:payment_refused.other');
}
