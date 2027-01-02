/**
 * Where a wallet notification opens: the TriciCoin tab, on the gift it announces when it is one
 * (`data.transfer_id`, 00393). The history moves on, so the row can be far from the top (TG-122).
 *
 * `opened` makes each tap a new visit: the tab stays mounted, and the same gift opened twice would
 * change nothing in its params.
 */
export function walletNotificationRoute(data: unknown, opened: number = Date.now()): '/(tabs)/wallet' | `/(tabs)/wallet?${string}` {
  const transferId = (data as { transfer_id?: unknown } | null | undefined)?.transfer_id;
  return typeof transferId === 'string' && transferId
    ? `/(tabs)/wallet?gift=${encodeURIComponent(transferId)}&opened=${opened}`
    : '/(tabs)/wallet';
}
