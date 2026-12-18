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

export type NotificationType =
  | 'ride_update'
  | 'ride_completed'
  | 'ride_canceled'
  | 'driver_assigned'
  | 'driver_arriving'
  | 'dispute_update'
  | 'wallet_credit'
  | 'wallet_debit'
  | 'promo'
  | 'referral_reward'
  | 'quest_completed'
  | 'system';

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
