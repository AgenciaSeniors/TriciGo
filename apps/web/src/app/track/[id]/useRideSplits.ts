'use client';

/**
 * The ride's fare splits on the rider's page: one list for the split card and
 * the payment line (TG-109), so the two never say different parts.
 *
 * Polled like SplitInviteBanner while the ride is on: an invitee can accept or
 * decline at any step (00612 lets the invitee answer in any status; a decline
 * deletes the row) and the page has no realtime channel for it. `splits` is
 * null until a read answers. A failed read keeps the last list (blanking it
 * would show the whole fare as the rider's part), and a list never read is
 * retried on the same interval even once the ride is closed.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { rideService } from '@tricigo/api';
import type { RideSplit } from '@tricigo/types';

export const SPLITS_POLL_MS = 20_000;

interface Options {
  /** Read at all: only the ride's rider sees the splits. */
  enabled: boolean;
  /** Keep reading every SPLITS_POLL_MS (the ride is on). */
  poll: boolean;
  /** A value whose change triggers a read now (the ride's status). */
  refreshKey?: unknown;
}

export function useRideSplits(rideId: string, { enabled, poll, refreshKey }: Options) {
  const [splits, setSplits] = useState<RideSplit[] | null>(null);
  const latest = useRef(0);

  const reload = useCallback(() => {
    const ticket = ++latest.current;
    rideService.getSplitsForRide(rideId)
      .then((rows) => { if (ticket === latest.current) setSplits(rows); })
      .catch(() => { /* keep the last list; the next read retries */ });
  }, [rideId]);

  // A late answer of an unmounted page must not land anywhere.
  useEffect(() => () => { latest.current += 1; }, []);

  // Read now when it is wanted and whenever the ride's status changes.
  useEffect(() => {
    if (enabled) reload();
  }, [enabled, reload, refreshKey]);

  // And keep reading while the ride is on, or until a first read answers.
  const keepReading = enabled && (poll || splits === null);
  useEffect(() => {
    if (!keepReading) return;
    const id = setInterval(reload, SPLITS_POLL_MS);
    return () => clearInterval(id);
  }, [keepReading, reload]);

  return { splits, reload };
}
