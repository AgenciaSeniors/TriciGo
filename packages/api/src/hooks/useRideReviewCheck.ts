import { useCallback, useEffect, useRef, useState } from 'react';
import { reviewService } from '../services/review.service';
import { useKeptReview } from './useKeptReview';

/**
 * - unknown: not asked yet, or the first answer is on its way.
 * - failed: the question got no answer. Not the same as rated: ask again.
 * - rated: there is a rating already, and it cannot be changed.
 * - kept: rated on this phone, waiting for a connection (TG-334). It cannot be changed either.
 * - open: the ride can be rated.
 */
export type RideReviewState = 'unknown' | 'failed' | 'rated' | 'kept' | 'open';

/**
 * Whether a ride can still be rated by this person, once per ride. The web and
 * the app asked once and took a failed read as "already rated", so one lost
 * request hid the rating until the page was opened again (TG-131).
 *
 * `checkAgain` only does something after a failed read: call it from a "retry"
 * button and whenever the screen or the connection comes back.
 */
export function useRideReviewCheck(rideId: string | null | undefined, reviewerId: string | null | undefined) {
  const [state, setState] = useState<RideReviewState>('unknown');
  const [checking, setChecking] = useState(false);
  const stateRef = useRef<RideReviewState>('unknown');
  // Only the last read counts: an older one must not reopen a rated ride.
  const lastRead = useRef(0);
  const kept = useKeptReview(rideId, reviewerId) === 'waiting';

  const settle = useCallback((next: RideReviewState) => {
    stateRef.current = next;
    setState(next);
    setChecking(false);
  }, []);

  const check = useCallback(async () => {
    if (!rideId || !reviewerId) return;
    const read = ++lastRead.current;
    setChecking(true);
    let next: RideReviewState;
    try {
      next = (await reviewService.getReviewForRide(rideId, reviewerId)) ? 'rated' : 'open';
    } catch {
      next = 'failed';
    }
    if (read === lastRead.current) settle(next);
  }, [rideId, reviewerId, settle]);

  useEffect(() => {
    settle('unknown');
    // Once it went out, or the server rejected it for good, the server says which.
    if (!kept) void check();
    return () => { lastRead.current += 1; };
  }, [check, settle, kept]);

  const checkAgain = useCallback(() => {
    if (stateRef.current === 'failed') void check();
  }, [check]);

  const markRated = useCallback(() => {
    lastRead.current += 1;
    settle('rated');
  }, [settle]);

  return { state: kept ? 'kept' as const : state, checking, checkAgain, markRated };
}
