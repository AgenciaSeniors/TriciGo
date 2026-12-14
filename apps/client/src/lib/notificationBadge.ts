import { getSupabaseClient } from '@tricigo/api';
import type { AppNotification } from '@tricigo/types';

// Only these ride milestones need attention on Home. All steps stay in the inbox.
const IMPORTANT_RIDE_STATUSES = ['accepted', 'arrived_at_pickup', 'canceled', 'completed'];
const RIDE_STEP_TYPES = ['ride', 'ride_update', 'ride_updates', 'proximity', 'ride_matching'];

export function countsTowardHomeBadge(notification: Pick<AppNotification, 'type' | 'data' | 'read'>): boolean {
  if (notification.read) return false;
  const type: string = notification.type;
  if (!RIDE_STEP_TYPES.includes(type)) return true;
  return (type === 'ride' || type === 'ride_update') &&
    IMPORTANT_RIDE_STATUSES.includes(String(notification.data?.status ?? ''));
}

/** Count on the server, independently of the inbox's current page and read filter. */
export async function getHomeBadgeCount(userId: string): Promise<number> {
  const { count, error } = await getSupabaseClient()
    .from('notifications')
    .select('*', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('read', false)
    .or(
      `type.not.in.(${RIDE_STEP_TYPES.join(',')}),and(type.in.(ride,ride_update),data->>status.in.(${IMPORTANT_RIDE_STATUSES.join(',')}))`,
    );
  if (error) throw error;
  return count ?? 0;
}
