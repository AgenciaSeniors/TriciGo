import { walletService } from '@tricigo/api/services/wallet';
import type { WalletMovement, WalletMovementCursor, WalletMovementFilter } from '@tricigo/types';
import type { WalletTxnKind } from '@tricigo/utils';

/** Movements the TriciCoin tab reads at a time. */
export const HISTORY_PAGE_SIZE = 20;
/** The most pages one read brings back at once: WALLET_MOVEMENTS_MAX_PAGE rows (00778). */
export const HISTORY_MAX_PAGES = 50;
/** The most pages in a row with nothing to show that one read goes through. */
const MAX_EMPTY_PAGES = 6;

/** What is loaded of the history for one filter. */
export interface LoadedHistory {
  items: WalletMovement[];
  /** Where the next page starts, null at the end. */
  next: WalletMovementCursor | null;
  /** Pages read so far. */
  pages: number;
}

/**
 * Reads `pages` pages of the history from `cursor` (null: from the newest movement).
 *
 * Without 00778 a page can hold only movements of 0, which are not listed, and say that more follow:
 * it goes on to the next one, MAX_EMPTY_PAGES at most. The result can still be empty with a `next`,
 * and that is not an empty history. `current` says whether the answer is still wanted.
 */
export async function readHistory(
  accountId: string,
  filter: WalletMovementFilter,
  cursor: WalletMovementCursor | null,
  pages: number,
  current: () => boolean,
): Promise<LoadedHistory & { degraded: boolean }> {
  let page = await walletService.getMovements({ accountId, filter, cursor, limit: pages * HISTORY_PAGE_SIZE });
  let read = pages;
  for (let empty = 1; empty < MAX_EMPTY_PAGES && page.items.length === 0 && page.next && current(); empty++) {
    page = await walletService.getMovements({ accountId, filter, cursor: page.next, limit: HISTORY_PAGE_SIZE });
    read += 1;
  }
  return { items: page.items, next: page.next, pages: read, degraded: page.degraded };
}

/** `loaded` followed by the page that starts where it ends. */
export function withNextPage(loaded: LoadedHistory, page: LoadedHistory): LoadedHistory {
  const known = new Set(loaded.items.map((m) => m.transaction_id));
  return {
    items: [...loaded.items, ...page.items.filter((m) => !known.has(m.transaction_id))],
    next: page.next,
    pages: loaded.pages + page.pages,
  };
}

export function sameCursor(a: WalletMovementCursor | null, b: WalletMovementCursor | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What walletTxnIcon needs of a movement. */
export function movementIconView(movement: Pick<WalletMovement, 'kind' | 'net_amount'>): { kind: WalletTxnKind; direction: 'in' | 'out' } {
  const { kind } = movement;
  return {
    kind: kind === 'gift_reversal' || kind === 'recharge_recovery' ? 'refund' : kind === 'other' ? 'adjustment' : kind,
    direction: movement.net_amount > 0 ? 'in' : 'out',
  };
}

/** Error codes of walletService.getMovements. */
export function historyErrorCode(err: unknown): string | undefined {
  return (err as { code?: string } | null)?.code;
}
