import type { Ride } from '@tricigo/types';
import type { useRideStore } from '@/stores/ride.store';

type RideState = ReturnType<typeof useRideStore.getState>;

/** Whether another trip can be asked for next to these: one more, and only one of the two is their own. */
export const canBookBeside = (rides: readonly Pick<Ride, 'requester_rides_along'>[], guestRidesEnabled: boolean): boolean =>
  rides.length < 2 && (guestRidesEnabled || rides.every((ride) => ride.requester_rides_along === false));

/**
 * Whether a screen that is not the home can open a booking (startBooking), by the same rule as the home's bar
 * of rides. `unrated`: the last trip ended and is still on the home, which books nothing until it is closed
 * there. One whose rating waits in the bar does not hold it.
 */
export function bookingRoom(
  state: Pick<RideState, 'activeRide' | 'activeRidesById' | 'guestRidesEnabled' | 'motoReplacement' | 'pendingReviewsById'>,
  userId: string | undefined,
): 'open' | 'busy' | 'unrated' {
  const { activeRide } = state;
  const ended = activeRide !== null && ['completed', 'canceled', 'disputed'].includes(activeRide.status);
  const rides = Object.values(state.activeRidesById).filter((ride) => ride.customer_id === userId);
  if (activeRide && !ended && !rides.some((ride) => ride.id === activeRide.id)) rides.push(activeRide);
  if (state.motoReplacement || !canBookBeside(rides, state.guestRidesEnabled)) return 'busy';
  return ended && !state.pendingReviewsById[activeRide.id] ? 'unrated' : 'open';
}

/** A booking that is half made and has what a rider would have to write again: its stops, or what is sent and to whom. */
export function hasWrittenBooking({ flowStep, bookingStep, draft }: Pick<RideState, 'flowStep' | 'bookingStep' | 'draft'>): boolean {
  if (flowStep !== 'selecting' && !bookingStep) return false;
  const { deliveryVehicleType: _vehicle, ...written } = draft.delivery;
  return draft.waypoints.some((stop) => stop.location !== null) || Object.values(written).some((value) => (typeof value === 'string' ? value.trim() !== '' : !!value));
}
