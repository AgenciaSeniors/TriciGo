import { useEffect, useState } from 'react';
import type { LedgerTransaction, Ride, WalletMovement } from '@tricigo/types';

export type WalletRide = Pick<Ride, 'id' | 'final_fare_cup' | 'payment_method'>;

/** A row of the history: a ledger transaction (00729) or a movement of one wallet (00778, TG-122). */
export type WalletRideRow = LedgerTransaction | Pick<WalletMovement, 'ride_id' | 'txn_type'>;

export function walletRideId(row: WalletRideRow): string | null {
  if ('ride_id' in row) return row.ride_id;
  return row.reference_type === 'ride' ? row.reference_id : null;
}

export function walletRideFare(
  row: WalletRideRow,
  signedAmount: number | null,
  ride: WalletRide | undefined,
) {
  const type = 'ride_id' in row ? row.txn_type : row.type;
  if (type !== 'ride_payment' || signedAmount == null || signedAmount >= 0 || ride?.final_fare_cup == null) {
    return null;
  }
  return {
    cup: ride.final_fare_cup,
    partial: ride.payment_method === 'mixed' || -signedAmount < ride.final_fare_cup,
  };
}

export function useWalletRideLinks(
  scope: string | null,
  transactions: readonly WalletRideRow[],
  read: (rideIds: string[]) => Promise<WalletRide[]>,
) {
  const [result, setResult] = useState<{ scope: string; rides: Map<string, WalletRide> }>();
  useEffect(() => {
    if (!scope) return;
    const ids = [...new Set(transactions.map(walletRideId).filter((id): id is string => !!id))];
    if (ids.length === 0) return;

    let canceled = false;
    // Keep PostgREST request URLs small when the user has paged through the wallet.
    const requests: Promise<WalletRide[]>[] = [];
    for (let i = 0; i < ids.length; i += 50) {
      requests.push(read(ids.slice(i, i + 50)).catch(() => []));
    }
    void Promise.all(requests).then((pages) => {
      if (!canceled) setResult({ scope, rides: new Map(pages.flat().map((ride) => [ride.id, ride])) });
    });
    return () => { canceled = true; };
  }, [scope, transactions, read]);

  return result?.scope === scope ? result?.rides : undefined;
}
