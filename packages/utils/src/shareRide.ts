// ============================================================
// TriciGo — Share Ride Utilities
// Single source of truth for share URLs and token management
// ============================================================

/** Canonical base URL for public shared ride tracking */
export const SHARE_BASE_URL = 'https://tricigo.com/track/share';

/**
 * Build a full share URL from a token.
 * All consumers MUST use this instead of hardcoding domains.
 */
export function buildShareUrl(token: string): string {
  return `${SHARE_BASE_URL}/${token}`;
}

/**
 * Whether the active ride screen says "Viaje compartido" and offers "Dejar de
 * compartir". Shared by the rider app and the web (TG-18, point 7).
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

/**
 * Storage key that remembers the rider shared this ride's link (AsyncStorage
 * in the app, localStorage on the web). One key per ride.
 */
export function sharedByRiderKey(rideId: string): string {
  return `tricigo_ride_shared:${rideId}`;
}
