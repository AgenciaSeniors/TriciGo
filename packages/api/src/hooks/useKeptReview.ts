import { useSyncExternalStore } from 'react';
import { isReviewKept } from '../lib/offlineMutations';
import { onQueueChange } from '../lib/offlineQueue';

/**
 * This person already rated the ride and the rating waits on the phone for a
 * connection (TG-334). It counts like a sent one: nothing offers to rate again.
 * False again once it goes out, and if the server rejects it for good.
 */
export function useKeptReview(rideId: string | null | undefined, reviewerId: string | null | undefined): boolean {
  const kept = () => isReviewKept(rideId, reviewerId);
  return useSyncExternalStore(onQueueChange, kept, kept);
}
