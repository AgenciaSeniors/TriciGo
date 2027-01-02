/**
 * "Rechazar" on an offer card (TG-41). The card closes at once, as before; then the server is told
 * (reject_ride_offer, migration 00711), so the offer stops being pending and the next dispatch round
 * can start without waiting for it to expire. The call is never awaited: a slow or missing network
 * must not keep the card on screen, and before the migration is applied the call answers
 * `unavailable` and nothing else changes.
 *
 * The refusal carries the offer_expires_at of the card the driver tapped, taken from the ride that
 * card rendered. Every re-arm of an offer (the rider raising the fare, support) gives it a new
 * expiry, so a refusal that reaches the server late cannot reject the newer offer the driver has
 * not seen yet: the server answers `offer_changed` and leaves it alone.
 *
 * The expiry is never read back from the store at tap time (cross-review R1): by then the store may
 * hold a re-armed copy of the offer (a stale callback would send the new expiry) or no copy at all
 * (a repeated tap after the card closed would send nothing to compare). Without an expiry the
 * refusal is not sent: an unbound refusal would reject whatever offer is open. The card still
 * closes, and the offer expires on its own, as before TG-41.
 */
export interface RejectOfferDeps {
  /** Hides the card and remembers the fare refused (the store's dismissRequest). */
  dismiss: (rideId: string) => void;
  /** Tells the server (rideOfferService.reject). */
  reject: (rideId: string, seenExpiresAt: string) => Promise<unknown>;
  /** A failure to reach the server: only reported, the card is already closed. */
  onError: (rideId: string, error: unknown) => void;
}

/** Closes the card, then tells the server in the background. Never throws. */
export function rejectOfferInBackground(
  rideId: string,
  seenExpiresAt: string | null | undefined,
  deps: RejectOfferDeps,
): void {
  deps.dismiss(rideId);
  if (!seenExpiresAt) return;
  let call: Promise<unknown>;
  try {
    call = deps.reject(rideId, seenExpiresAt);
  } catch (error) {
    deps.onError(rideId, error);
    return;
  }
  void Promise.resolve(call).catch((error: unknown) => deps.onError(rideId, error));
}
