// ============================================================
// Who a trip action was started for (TG-96).
//
// A step, "Finalizar", "Terminar", a cancellation, an accept, the sync and the trip poll all wait for
// the server, or for the phone's storage, while the app goes on: support can put another ride on
// screen, the same ride can leave and come back, another driver can sign in on this phone. What comes
// back is about what the action was started for, not about whatever is there by then.
//
// So each one takes an owner before it waits: the account, the ride and the attempt. Every result (an
// answer, a failure, a read-back, a write that finishes late, a button of a question left open) passes
// ownsTrip before it touches anything: the trip on screen, the kept step, the step button, the far-pin
// question, the GPS binding, a message. There is no other check to add next to it.
//
// What it does not decide is which of two snapshots of the same ride is newer: that is the version
// gate (applyServerTrip), which takes the owner as its ticket.
// ============================================================

import { logger } from '@tricigo/utils';
import { useDriverStore } from './driver.store';
import { useDriverRideStore, type TripActionKind, type TripTicket } from './ride.store';

export interface TripOwner extends TripTicket {
  /** driver_profiles.id of the account that was signed in. */
  driverId: string;
  /** The ride on screen it was started for. Null: this driver's active trip, whichever it is (the sync, an accept). */
  rideId: string | null;
  /** The tap. A later tap of the same kind makes it old. Null: not a tap (the sync, the poll). */
  attempt: { kind: TripActionKind; n: number } | null;
}

/** Taken before waiting, with what the screen had applied by then (the ticket of applyServerTrip). */
export function tripOwner(driverId: string, rideId: string | null, attempt: TripOwner['attempt'] = null): TripOwner {
  return { ...useDriverRideStore.getState().tripTicket(), driverId, rideId, attempt };
}

/** The account is still the one signed in: for what belongs to the driver and not to a ride (a pause of offers). */
export function isAccountSignedIn(driverId: string): boolean {
  return useDriverStore.getState().profile?.id === driverId;
}

/**
 * What the action was started for is still what the app has: the same account, the same ride without
 * having left the screen (the epoch), and no later tap. False: drop the result whole.
 */
export function ownsTrip(owner: TripOwner): boolean {
  const { activeTrip, tripEpoch, attempts } = useDriverRideStore.getState();
  const lost = !isAccountSignedIn(owner.driverId) ? 'account'
    : owner.epoch !== tripEpoch || (owner.rideId !== null && activeTrip?.id !== owner.rideId) ? 'ride'
    : owner.attempt && attempts[owner.attempt.kind] !== owner.attempt.n ? 'attempt'
    : null;
  if (!lost) return true;
  logger.info('[DriverRide] dropped a late result', {
    lost, ride_id: owner.rideId, action: owner.attempt?.kind ?? 'sync', screen_ride_id: activeTrip?.id ?? null,
  });
  return false;
}
