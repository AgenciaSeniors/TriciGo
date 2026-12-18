// ============================================================
// TriciGo — what support needs to know before and after acting on an account (TG-139)
//
// The history of blocks and driver decisions (ops_account_history, 00738: operators cannot read
// admin_actions) and the rides the person has open, which neither a block nor a suspension touches.
// ============================================================

import type { RideStatus } from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { isMissingRpc } from './_ops-rpc';

export type AccountAction =
  | 'block_user' | 'unblock_user'
  | 'suspend_driver' | 'approve_driver' | 'reject_driver' | 'auto_approve_driver';

export interface AccountHistoryEntry {
  action: AccountAction;
  reason: string | null;
  created_at: string;
  /** Null when the staff account has no name. */
  actor_name: string | null;
}

export interface OpenRide {
  id: string;
  status: RideStatus;
  pickup_address: string;
  dropoff_address: string;
  /** The side of the ride the person is on. */
  role: 'rider' | 'driver';
}

/** Every status before the ride ends. */
const OPEN_STATUSES: RideStatus[] = [
  'searching', 'accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination',
];
const OPEN_COLUMNS = 'id, status, pickup_address, dropoff_address';

export const accountOpsService = {
  /** Newest first. Null when the function is not deployed yet (00738): not the same as "no history". */
  async getHistory(userId: string): Promise<AccountHistoryEntry[] | null> {
    const { data, error } = await getSupabaseClient().rpc('ops_account_history', { p_user_id: userId });
    if (error) {
      if (isMissingRpc(error)) return null;
      throw error;
    }
    return (data ?? []) as AccountHistoryEntry[];
  },

  /** The rides the person has open, as a rider and as a driver. Throws when either read fails. */
  async getOpenRides(userId: string): Promise<OpenRide[]> {
    const supabase = getSupabaseClient();
    const [asRider, profiles] = await Promise.all([
      supabase.from('rides').select(OPEN_COLUMNS).eq('customer_id', userId).in('status', OPEN_STATUSES),
      supabase.from('driver_profiles').select('id').eq('user_id', userId),
    ]);
    if (asRider.error) throw asRider.error;
    if (profiles.error) throw profiles.error;
    const rides = ((asRider.data ?? []) as Omit<OpenRide, 'role'>[]).map((r): OpenRide => ({ ...r, role: 'rider' }));
    const profileIds = ((profiles.data ?? []) as { id: string }[]).map((p) => p.id);
    if (profileIds.length === 0) return rides;
    const asDriver = await supabase.from('rides').select(OPEN_COLUMNS).in('driver_id', profileIds).in('status', OPEN_STATUSES);
    if (asDriver.error) throw asDriver.error;
    return [...rides, ...((asDriver.data ?? []) as Omit<OpenRide, 'role'>[]).map((r): OpenRide => ({ ...r, role: 'driver' }))];
  },
};
