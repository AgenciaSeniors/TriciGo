import type { Ride } from '@tricigo/types';

/**
 * Whether the home tab hides its tab bar.
 *
 * BUG-235: no tabs under the trip, so the driver stays on the map and its buttons until it is closed.
 * Only on the home tab, where the trip is. The others keep their bar: on an iPhone it is the only way
 * to the trip, and one can be there while the driver looks at another tab. Support gives them one, the
 * server returns one it had released, or the notice of a payment opens "Ganancias" in the middle of it.
 */
export function tabBarHidden(activeTrip: Pick<Ride, 'status'> | null): boolean {
  return !!activeTrip && activeTrip.status !== 'completed' && activeTrip.status !== 'canceled';
}
