// TG-355: the only place that writes the automatic pickup and the shared
// "where the rider is" (latest fix + the AsyncStorage cache). Every writer
// (home screen, service picker, focus refresh, request check, search origin,
// map centre) passes the number its read took from beginPositionRead, so only
// the latest read may write. See lib/freshPickup for the rules.
import { useRideStore } from '@/stores/ride.store';
import {
  claimAutoPickupWrite,
  isAutomaticPickup,
  type LatLng,
} from '@/lib/freshPickup';
import { recordFix } from '@/lib/userLocation';

export { recordFix };

/** Only while the rider is choosing a trip (and no paused booking waits). */
export function canUpdateAutoPickup(): boolean {
  const s = useRideStore.getState();
  if (s.activeRide) return false;
  // A booking paused behind another screen (several rides): its draft waits as it is.
  if (s.bookingStep && s.bookingStep !== s.flowStep) return false;
  return s.flowStep === 'idle' || s.flowStep === 'selecting' || s.flowStep === 'reviewing';
}

/**
 * Write the automatic pickup for this read. False when a later read already
 * wrote it. The draft follows only while its pickup is still automatic; the
 * prefetched copy (one-tap booking) follows anyway.
 */
export function writeAutoPickup(readId: number, address: string, location: LatLng): boolean {
  if (!claimAutoPickupWrite(readId)) return false;
  const store = useRideStore.getState();
  store.setPrefetchedPickup({ address, location });
  if (canUpdateAutoPickup() && isAutomaticPickup(store.draft.pickup)) store.setAutoPickup(address, location);
  return true;
}
