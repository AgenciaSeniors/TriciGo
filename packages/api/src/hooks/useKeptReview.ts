import { useRef, useSyncExternalStore } from 'react';
import { reviewOnPhone } from '../lib/offlineMutations';
import { onQueueChange } from '../lib/offlineQueue';

/**
 * This person rated the ride without a connection (TG-334): 'waiting' on the phone, or 'sent' from
 * it while this screen was open. Either way it is rated, and nothing offers to rate it again.
 * Null when there was none, and when the server rejected it for good.
 */
export function useKeptReview(rideId: string | null | undefined, reviewerId: string | null | undefined): 'waiting' | 'sent' | null {
  const read = () => reviewOnPhone(rideId, reviewerId);
  const now = useSyncExternalStore(onQueueChange, read, read);
  const waited = useRef<string | null>(null);
  const review = `${rideId}:${reviewerId}`;
  if (now) waited.current = now === 'waiting' ? review : null;
  if (now === 'waiting') return 'waiting';
  return waited.current === review ? 'sent' : null;
}
