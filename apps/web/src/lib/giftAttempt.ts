// The key of a gift whose answer was lost (00518). The server knows a gift by its key: sent again with the
// same one, it returns the first gift instead of charging another. The page kept the key only while the
// form did not change, so «Cambiar» and the same friend again, or a reload, charged the same gift twice.
//
// So the key is of the gift (who, to whom, how much and with what message), it lives in this tab, and it
// goes away when the server says that the gift went out.

import { newGiftIdempotencyKey } from '@tricigo/utils';

export interface GiftDraft { from: string; to: string; amount: number; note: string }

/** After this, the same gift is another gift. */
const KEPT_MS = 60 * 60_000;

const name = (gift: GiftDraft) => `tricigo_gift:${JSON.stringify([gift.from, gift.to, gift.amount, gift.note])}`;
/** Where the browser does not keep it. */
const here = new Map<string, string>();

function read(at: string): { key: string; since: number } | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(at) ?? here.get(at) ?? 'null') as { key?: unknown; since?: unknown } | null;
    return typeof kept?.key === 'string' && typeof kept.since === 'number' && Date.now() - kept.since < KEPT_MS
      ? { key: kept.key, since: kept.since } : null;
  } catch {
    return null;
  }
}

/** The key to send this gift with: the one of the attempt nobody answered, or a new one. */
export function giftKey(gift: GiftDraft): string {
  const at = name(gift);
  const kept = read(at);
  if (kept) return kept.key;
  const key = newGiftIdempotencyKey();
  const attempt = JSON.stringify({ key, since: Date.now() });
  here.set(at, attempt);
  try { window.sessionStorage.setItem(at, attempt); } catch { /* it stays in this page */ }
  return key;
}

/** The gift went out: the same one again is another gift. */
export function forgetGift(gift: GiftDraft): void {
  const at = name(gift);
  here.delete(at);
  try { window.sessionStorage.removeItem(at); } catch { /* it kept nothing */ }
}
