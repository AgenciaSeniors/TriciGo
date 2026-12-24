// ============================================================
// TriciGo — In-App Notification Types
// ============================================================

import type { PanelPerson } from './user';

export interface NotificationLog {
  id: string;
  title: string;
  body: string;
  target_type: string;
  target_user_id: string | null;
  recipient?: PanelPerson | null;
  sent_by: string | null;
  sent_count: number;
  created_at: string;
}

/**
 * What `notifications.type` can hold: the category send-push was called with, and the CHECK of the
 * table (00532). The icons of both inboxes are a Record over this (@tricigo/ui/NotificationIcon), so
 * a new category does not compile until it has its drawing.
 */
export const NOTIFICATION_TYPES = [
  'ride',
  'ride_offer',
  'ride_matching',
  'proximity',
  'chat',
  'scheduled_ride',
  'delivery',
  'payment',
  'wallet_recharge',
  'wallet_recharge_refund',
  'wallet_credit',
  'wallet_debit',
  'lost_item',
  'dispute_update',
  'sos',
  'promo',
  'announcement',
  'campaign',
  'blog',
  'news',
  'system',
  // The one-shot bonus of 00245, which the panel can still send.
  'wallet_v2_migration',
  // Nothing writes these any more, but rows that have them stay.
  'ride_updates',
  'partner_coupon',
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

export interface AppNotification {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  data: Record<string, unknown> | null;
  read: boolean;
  created_at: string;
}
