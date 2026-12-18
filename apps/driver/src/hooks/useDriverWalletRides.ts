import { useEffect, useMemo, useRef, useState } from 'react';
import { walletService, type WalletTransactionRide } from '@tricigo/api/services/wallet';
import type { LedgerTransaction } from '@tricigo/types';
import { walletRideId } from '@tricigo/utils/walletRideLinks';

export function useDriverWalletRides(
  userId: string | undefined,
  accountId: string | null | undefined,
  transactions: readonly LedgerTransaction[],
) {
  const scope = useMemo(() => ({ userId, accountId }), [userId, accountId]);
  const session = useRef<{ requested: Set<string> } | null>(null);
  const [result, setResult] = useState<{ scope: typeof scope; rides: Map<string, WalletTransactionRide> }>();

  useEffect(() => {
    session.current = { requested: new Set() };
    return () => { session.current = null; };
  }, [scope]);

  useEffect(() => {
    const active = session.current;
    if (!scope.userId || !scope.accountId || !active) return;

    const ids = [...new Set(transactions.map(walletRideId))].filter(
      (id): id is string => !!id && !active.requested.has(id),
    );
    // A normal page fits in one request. An earnings refresh may restore many
    // pages at once, so keep the URL bounded in that case.
    for (let start = 0; start < ids.length; start += 50) {
      const batch = ids.slice(start, start + 50);
      batch.forEach((id) => active.requested.add(id));
      void walletService.getTransactionRides(batch).then((rides) => {
        if (session.current !== active || !rides.length) return;
        setResult((previous) => {
          const next = new Map(previous?.scope === scope ? previous.rides : undefined);
          for (const ride of rides) next.set(ride.id, ride);
          return { scope, rides: next };
        });
      }).catch(() => {
        // Keep the ledger rows usable and allow the next refresh to retry.
        batch.forEach((id) => active.requested.delete(id));
      });
    }
  }, [scope, transactions]);

  return result?.scope === scope ? result.rides : undefined;
}
