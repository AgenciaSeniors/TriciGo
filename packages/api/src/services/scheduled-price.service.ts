// The price of a scheduled ride follows the forecast (migration 00835): down by itself, up only with the
// rider's yes. This is the reading of those changes and the answer. Without the migration there is nothing
// to show, and nothing to answer.
import { getSupabaseClient } from '../client';
import { AppError } from '../errors';
import { isMissingRpc, throwIfRefused } from './ride-assist.service';

/** The last change of a ride that still waits for its hour. The amounts are what the rider pays. */
export interface ScheduledPriceChange {
  id: string;
  ride_id: string;
  /** asked: rain is expected and the ride keeps `pays_before_cup` until there is a yes. */
  status: 'lowered' | 'asked' | 'accepted';
  pays_before_cup: number;
  pays_after_cup: number;
}

/** Every change of a ride, for support. */
export interface ScheduledPriceHistoryRow {
  id: string;
  status: 'lowered' | 'asked' | 'accepted' | 'declined' | 'withdrawn';
  multiplier_before: number;
  multiplier_after: number;
  pays_before_cup: number;
  pays_after_cup: number;
  created_at: string;
  answered_at: string | null;
}

export const scheduledPriceService = {
  /** Those of every ride of the rider that waits. Null when they could not be read. */
  async getMine(): Promise<ScheduledPriceChange[] | null> {
    try {
      const { data, error } = await getSupabaseClient().rpc('get_my_scheduled_price_changes');
      if (error) return isMissingRpc(error) ? [] : null;
      return Array.isArray(data) ? (data as ScheduledPriceChange[]) : [];
    } catch {
      return null;
    }
  },

  /** What the rider pays after the answer. A refusal is an AppError with the server's code (409). */
  async answer(changeId: string, accept: boolean): Promise<number> {
    const { data, error } = await getSupabaseClient().rpc('answer_scheduled_price_change', { p_change_id: changeId, p_accept: accept });
    if (error) throw error;
    throwIfRefused('answer_scheduled_price_change', data);
    const pays = (data as { pays_cup?: unknown } | null)?.pays_cup;
    if (typeof pays !== 'number') throw new AppError('answer_scheduled_price_change did not answer', 'UNKNOWN', 500);
    return pays;
  },

  /** For support. Empty without the migration. */
  async getHistory(rideId: string): Promise<ScheduledPriceHistoryRow[]> {
    const { data, error } = await getSupabaseClient().rpc('admin_scheduled_price_changes', { p_ride_id: rideId });
    if (error) {
      if (isMissingRpc(error)) return [];
      throw error;
    }
    return Array.isArray(data) ? (data as ScheduledPriceHistoryRow[]) : [];
  },
};
