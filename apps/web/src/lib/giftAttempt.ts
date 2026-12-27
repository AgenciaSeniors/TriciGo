// The key of a gift whose answer was lost (00518). The server knows a gift by its key: sent again with the
// same one, it returns the first gift instead of charging another. The page kept the key only while the
// form did not change, so «Cambiar» and the same friend again, or a reload, charged the same gift twice.
//
// So the key is of the gift (who, to whom and how much; another message does not make it another one). It
// lives in this tab, with no time limit: the page says that sending it again is safe, and that has to be
// true for as long as it is on the screen. It goes away when the server says how the gift ended.

import { newGiftIdempotencyKey } from '@tricigo/utils';

export interface GiftDraft { from: string; to: string; amount: number }

const name = (gift: GiftDraft) => `tricigo_gift:${gift.from}:${gift.to}:${gift.amount}`;
/** For a browser that keeps nothing: it stays in this page. */
const here = new Map<string, string>();

function kept(at: string): string | null {
  try {
    return window.sessionStorage.getItem(at) ?? here.get(at) ?? null;
  } catch {
    return here.get(at) ?? null;
  }
}

/** The key to send this gift with. `again`: an earlier try of it never got its answer, so it may have gone out. */
export function startGift(gift: GiftDraft): { key: string; again: boolean } {
  const at = name(gift);
  const before = kept(at);
  if (before) return { key: before, again: true };
  const key = newGiftIdempotencyKey();
  try { window.sessionStorage.setItem(at, key); } catch { here.set(at, key); }
  return { key, again: false };
}

/** It is known how the gift ended: the same one again is another gift. */
export function forgetGift(gift: GiftDraft): void {
  const at = name(gift);
  here.delete(at);
  try { window.sessionStorage.removeItem(at); } catch { /* it kept nothing */ }
}
