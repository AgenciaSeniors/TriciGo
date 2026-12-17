import { useCallback, useEffect, useRef, useState } from 'react';
import { isUsableUsdCupRate } from './currency';

/** Account-scoped optional FX, refreshed independently of wallet balances and movements. */
export function useWalletExchangeRate(
  ownerId: string | null | undefined,
  read: () => Promise<number | null>,
): readonly [number | null, () => void] {
  const [confirmed, setConfirmed] = useState<{ ownerId: typeof ownerId; rate: number } | null>(null);
  const reads = useRef({ sequence: 0 });
  useEffect(() => {
    const current = reads.current;
    ++current.sequence;
    setConfirmed(null);
    return () => { ++current.sequence; };
  }, [ownerId]);
  const refresh = useCallback(() => {
    if (!ownerId) return;
    const seq = ++reads.current.sequence;
    void read().then((rate) => {
      if (seq !== reads.current.sequence || !isUsableUsdCupRate(rate)) return;
      setConfirmed({ ownerId, rate });
    }).catch(() => { /* Keep this account's last successful display rate. */ });
  }, [ownerId, read]);
  return [confirmed?.ownerId === ownerId ? confirmed?.rate ?? null : null, refresh];
}
