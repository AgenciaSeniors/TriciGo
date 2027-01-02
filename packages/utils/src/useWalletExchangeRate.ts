import { useCallback, useEffect, useRef, useState } from 'react';
import { isUsableUsdCupRate } from './currency';

interface WalletRate {
  rate: number;
  fromElToque: boolean;
}

/**
 * Account-scoped optional FX, refreshed independently of wallet balances and movements. The last
 * value says whether the rate in sight is elTOQUE's: it came in the same answer as the number, so a
 * later read of another screen does not change whose it is (TG-489).
 */
export function useWalletExchangeRate(
  ownerId: string | null | undefined,
  read: () => Promise<WalletRate | null>,
): readonly [number | null, () => void, boolean] {
  const [confirmed, setConfirmed] = useState<WalletRate & { ownerId: typeof ownerId } | null>(null);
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
    void read().then((answer) => {
      if (seq !== reads.current.sequence || !answer || !isUsableUsdCupRate(answer.rate)) return;
      setConfirmed({ ownerId, rate: answer.rate, fromElToque: answer.fromElToque });
    }).catch(() => { /* Keep this account's last successful display rate. */ });
  }, [ownerId, read]);
  const mine = confirmed?.ownerId === ownerId ? confirmed : null;
  return [mine?.rate ?? null, refresh, mine?.fromElToque ?? false];
}
