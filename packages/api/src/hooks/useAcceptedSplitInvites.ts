import { useEffect, useState } from 'react';
import type { SplitInvite } from '@tricigo/types';
import { splitAmountTrc } from '@tricigo/utils';
import { rideService } from '../services/ride.service';

export function useAcceptedSplitInvites(userId: string | null | undefined) {
  const [tracked, setTracked] = useState<{ userId: string; invites: SplitInvite[] }>();
  const [result, setResult] = useState<{
    tracked: NonNullable<typeof tracked>;
    rows: Awaited<ReturnType<typeof rideService.getOwnSplitPayments>>;
  }>();
  const current = tracked?.userId === userId ? tracked : undefined;

  useEffect(() => {
    if (!current || !current.invites.length) return;
    const ids = current.invites.map(({ id }) => id);
    let canceled = false;
    let reading = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      try {
        const rows = await rideService.getOwnSplitPayments(current.userId, ids);
        if (canceled) return;
        setResult({ tracked: current, rows });
        if (rows.every((row) => row.payment_status === 'paid' || row.payment_status === 'failed')) {
          clearInterval(timer);
        }
      } catch {
        // A transient read failure does not change whether a payment was made.
      } finally {
        reading = false;
      }
    };
    const timer = setInterval(read, 20_000);
    void read();
    return () => {
      canceled = true;
      clearInterval(timer);
    };
  }, [current]);

  function track(invite: SplitInvite) {
    if (!userId) return;
    setTracked((previous) => ({
      userId,
      invites: [...(previous?.userId === userId ? previous.invites.filter(({ id }) => id !== invite.id) : []), invite],
    }));
  }

  const accepted = current?.invites.flatMap((invite) => {
    const row = result?.tracked.userId === userId ? result?.rows.find(({ id }) => id === invite.id) : undefined;
    if ((!row && result?.tracked === current) || row?.payment_status === 'failed') return [];
    const fare = invite.rides?.estimated_fare_trc;
    return [{
      invite,
      estimated: row?.payment_status !== 'paid' && fare != null
        ? splitAmountTrc(fare, row?.share_pct ?? invite.share_pct)
        : null,
      debited: row?.payment_status === 'paid' ? row.amount_trc : null,
    }];
  }) ?? [];

  return { accepted, track };
}
