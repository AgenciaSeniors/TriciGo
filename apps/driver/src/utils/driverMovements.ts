import { walletService, WALLET_MOVEMENTS_MAX_PAGE } from '@tricigo/api/services/wallet';
import type { WalletMovement, WalletMovementCursor } from '@tricigo/types';
import type { WalletTxnView } from '@tricigo/utils';

export type DriverMovement = WalletMovement & { id: string };

/** `giftReversal`: a gift that was taken back. It has its own title: "Reembolso" said nothing of it. */
export function movementView(row: WalletMovement): WalletTxnView & { giftReversal: boolean } {
  const signedAmount = row.net_amount;
  return {
    signedAmount,
    isCredit: signedAmount > 0,
    direction: signedAmount > 0 ? 'in' : 'out',
    isZero: false,
    giftReversal: row.kind === 'gift_reversal',
    kind: row.kind === 'gift_reversal' || row.kind === 'recharge_recovery' ? 'refund' : row.kind === 'other' ? 'adjustment' : row.kind,
  };
}

// 00778 uses a timestamp and id, 00729 uses raw offsets. Only the service
// knows which rows were consumed. In particular a zero net consumes one
// raw row, but none of the visible or exported movement limit.
export async function readDriverMovements(
  accountId: string,
  count: number,
  start: WalletMovementCursor | null,
  current: () => boolean,
) {
  const rows: DriverMovement[] = [];
  const seen = new Set<string>();
  const cursors = new Set<string>();
  const batch = Math.ceil(count / Math.ceil(count / WALLET_MOVEMENTS_MAX_PAGE));
  let next = start;
  do {
    if (!current()) return null;
    const key = JSON.stringify(next);
    if (cursors.has(key)) throw new Error('Repeated movement cursor');
    cursors.add(key);
    const page = await walletService.getMovements({
      accountId, filter: 'all', limit: Math.min(batch, count - rows.length), cursor: next,
    });
    if (!current()) return null;
    for (const item of page.items) {
      if (seen.has(item.transaction_id)) continue;
      seen.add(item.transaction_id);
      rows.push({ ...item, id: item.transaction_id });
    }
    next = page.next;
  } while (next && rows.length < count);
  return { rows, next };
}
