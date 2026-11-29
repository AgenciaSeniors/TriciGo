/**
 * "Rechazar" on an offer card (TG-41). The card closes at once, as before; then the server is told
 * (reject_ride_offer, migration 00711), so the offer stops being pending and the next dispatch round
 * can start without waiting for it to expire. The call is never awaited: a slow or missing network
 * must not keep the card on screen, and before the migration is applied the call answers
 * `unavailable` and nothing else changes.
 *
 * The refusal carries the card's offer_expires_at. Every re-arm of an offer (the rider raising the
 * fare, support) gives it a new expiry, so a refusal that reaches the server late cannot reject the
 * newer offer the driver has not seen yet: the server answers `offer_changed` and leaves it alone.
 */
export interface RejectOfferDeps {
  /** The offer_expires_at of the card on screen, or null. Read before `dismiss`, which removes the card. */
  seenExpiryOf: (rideId: string) => string | null;
  /** Hides the card and remembers the fare refused (the store's dismissRequest). */
  dismiss: (rideId: string) => void;
  /** Tells the server (rideOfferService.reject). */
  reject: (rideId: string, seenExpiresAt: string | null) => Promise<unknown>;
  /** A failure to reach the server: only reported, the card is already closed. */
  onError: (rideId: string, error: unknown) => void;
}

/** Closes the card, then tells the server in the background. Never throws. */
export function rejectOfferInBackground(rideId: string, deps: RejectOfferDeps): void {
  let seen: string | null = null;
  try {
    seen = deps.seenExpiryOf(rideId);
  } catch (error) {
    deps.onError(rideId, error);
  }
  deps.dismiss(rideId);
  let call: Promise<unknown>;
  try {
    call = deps.reject(rideId, seen);
  } catch (error) {
    deps.onError(rideId, error);
    return;
  }
  void Promise.resolve(call).catch((error: unknown) => deps.onError(rideId, error));
}
