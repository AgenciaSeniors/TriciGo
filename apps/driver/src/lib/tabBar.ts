import type { Ride } from '@tricigo/types';

/** BUG-235: keep the driver focused on the trip until it is closed. */
export function tabBarHidden(activeTrip: Pick<Ride, 'status'> | null): boolean {
  return !!activeTrip && activeTrip.status !== 'completed' && activeTrip.status !== 'canceled';
}
