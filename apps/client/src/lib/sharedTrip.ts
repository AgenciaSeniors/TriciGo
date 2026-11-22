/**
 * Whether the active ride screen says "Viaje compartido".
 *
 * The server creates the tracking link on every accepted ride, for the trusted
 * contacts' SMS. The screen used to say "Viaje compartido · Dejar de compartir"
 * whenever that link existed, so a rider with no trusted contacts who shared
 * nothing was told the ride was shared (QA R2-06). It is shared when the rider
 * shared the link from this ride, or has trusted contacts who get it
 * automatically.
 */
export function isTripShared(input: {
  shareToken: string | null | undefined;
  sharedByRider: boolean;
  autoShareContacts: number;
}): boolean {
  if (!input.shareToken) return false;
  return input.sharedByRider || input.autoShareContacts > 0;
}

/** AsyncStorage key that remembers the rider shared this ride's link. */
export function sharedByRiderKey(rideId: string): string {
  return `tricigo_ride_shared:${rideId}`;
}
