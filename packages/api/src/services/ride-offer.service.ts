// The driver's answer to an offer (TG-41, migration 00711). "Rechazar" used to stay in the phone: the
// offer remained pending until it expired, and the next dispatch round waited for it. reject_ride_offer
// marks it rejected on the server and, when it was the ride's last live offer, runs the next round.
import { getSupabaseClient } from '../client';
import { isMissingRpc } from './ride-assist.service';

/**
 * What the server answered (`status` of reject_ride_offer), or `unavailable` when the function is not
 * deployed yet (PGRST202, before 00711 is applied).
 */
export type RideOfferRejectStatus =
  | 'rejected'
  | 'already_rejected'
  | 'not_open'
  | 'not_found'
  | 'unauthenticated'
  | 'unavailable';

/** Whether the refusal started the next round: `offered`, `nothing_new` (undone), `failed`, `not_needed`. */
export type RideOfferNextRound = 'offered' | 'nothing_new' | 'failed' | 'not_needed';

export interface RideOfferRejectResult {
  status: RideOfferRejectStatus;
  nextRound: RideOfferNextRound | null;
}

export const rideOfferService = {
  /**
   * Refuses the caller's offer for a ride. Keyed by ride: the app only has the ride id, and a driver has
   * one offer per ride. Safe to call twice. Throws only on an unexpected error; the missing function
   * resolves to `unavailable`.
   */
  async reject(rideId: string): Promise<RideOfferRejectResult> {
    const { data, error } = await getSupabaseClient().rpc('reject_ride_offer', { p_ride_id: rideId });
    if (error) {
      if (isMissingRpc(error)) return { status: 'unavailable', nextRound: null };
      throw error;
    }
    const r = (data ?? {}) as { status?: RideOfferRejectStatus; next_round?: RideOfferNextRound };
    if (!r.status) throw new Error(`reject_ride_offer returned no status: ${JSON.stringify(data)}`);
    return { status: r.status, nextRound: r.next_round ?? null };
  },
};
