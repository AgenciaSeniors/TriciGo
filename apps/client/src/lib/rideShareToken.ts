import { useRideStore } from '@/stores/ride.store';

/**
 * Put the share token the server just gave into the active ride in the store.
 *
 * The ride screen decides whether to show "Viaje compartido · Dejar de
 * compartir" from `activeRide.share_token` (`isTripShared`). After "Dejar de
 * compartir" the store holds `null`, and sharing again from the safety sheet or
 * Profile → Safety created a new token on the server without writing it here,
 * so the indicator and the revoke button stayed hidden while a live link
 * existed (cross-review fix-qa-round6-v3, R1-01). The ride watcher does not
 * notice a change of `share_token` alone.
 *
 * Reads the store at call time, not a ride captured by a render, so it never
 * writes back older fields. Does nothing for another ride, for an empty token,
 * or when the store already has that token.
 */
export function rememberRideShareToken(rideId: string, token: string | null | undefined): void {
  if (!token) return;
  const { activeRide, setActiveRide } = useRideStore.getState();
  if (!activeRide || activeRide.id !== rideId || activeRide.share_token === token) return;
  setActiveRide({ ...activeRide, share_token: token });
}

/**
 * Clear the active ride's share token in the store after "Dejar de compartir".
 *
 * Like `rememberRideShareToken`, it reads the store at call time. Writing back
 * the ride a handler captured before the request put an older status in the
 * store (for example `driver_en_route` after the driver arrived), and the next
 * poll fired the arrival sound and notification a second time (dispatch review
 * of #1261).
 */
export function forgetRideShareToken(rideId: string): void {
  const { activeRide, setActiveRide } = useRideStore.getState();
  if (!activeRide || activeRide.id !== rideId || activeRide.share_token == null) return;
  setActiveRide({ ...activeRide, share_token: null });
}
