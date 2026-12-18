import { getSupabaseClient } from '@tricigo/api';
import type { AppNotification } from '@tricigo/types';

export interface DriverUnreadSnapshot {
  count: number;
  rows: Pick<AppNotification, 'id' | 'created_at'>[];
  countedBefore: string | null;
}

// Keep the same single request as notificationService.getUnreadSnapshot. The shared
// result drops the individual timestamps the driver needs when evicting IDs.
export async function getDriverUnreadSnapshot(userId: string): Promise<DriverUnreadSnapshot> {
  const { data, count, error } = await getSupabaseClient()
    .from('notifications')
    .select('id,created_at', { count: 'exact' })
    .eq('user_id', userId)
    .eq('read', false)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) throw error;
  const rows: DriverUnreadSnapshot['rows'] = data ?? [];
  const total = count ?? 0;
  return {
    count: total,
    rows,
    countedBefore: total > rows.length ? rows[rows.length - 1]?.created_at ?? null : null,
  };
}
