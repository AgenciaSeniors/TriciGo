// The driver's answer to an offer (TG-41, migration 00711). "Rechazar" used to stay in the phone: the
// offer remained pending until it expired, and the next dispatch round waited for it. reject_ride_offer
// marks it rejected on the server and, when it was the ride's last live offer, runs the next round.
import { getSupabaseClient } from '../client';
import { isMissingRpc } from './ride-assist.service';

/**
 * What the server answered (`status` of reject_ride_offer), or `unavailable` when the function is not
 * deployed yet (PGRST202, before 00711 is applied). `offer_changed`: the offer was re-armed (a fare
 * raise, support) after the card the driver refused, so the server left the new one alone.
 */
export type RideOfferRejectStatus =
  | 'rejected'
  | 'already_rejected'
  | 'not_open'
  | 'offer_changed'
  | 'not_found'
  | 'unauthenticated'
  | 'unavailable';

export const rideOfferService = {
  /**
   * Refuses the caller's offer for a ride. Keyed by ride: the app only has the ride id, and a driver has
   * one offer per ride. `seenExpiresAt` is the card's `offer_expires_at`, exactly as the server sent it:
   * it binds the refusal to that offer. Safe to call twice. Throws only on an unexpected error; the
   * missing function resolves to `unavailable`.
   */
  async reject(rideId: string, seenExpiresAt: string | null): Promise<RideOfferRejectStatus> {
    const { data, error } = await getSupabaseClient().rpc('reject_ride_offer', {
      p_ride_id: rideId,
      p_offer_expires_at: seenExpiresAt,
    });
    if (error) {
      if (isMissingRpc(error)) return 'unavailable';
      throw error;
    }
    const status = (data as { status?: RideOfferRejectStatus } | null)?.status;
    if (!status) throw new Error(`reject_ride_offer returned no status: ${JSON.stringify(data)}`);
    return status;
  },
};
