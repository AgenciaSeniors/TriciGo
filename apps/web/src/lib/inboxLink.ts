import type { AppNotification } from '@tricigo/types';
import { isScheduledPriceNotice } from '@tricigo/utils';
import { supportTicketId } from '@tricigo/utils/supportTicketPush';
import { openedDispute } from '@tricigo/utils/disputePush';
import type { IconName } from '@/components/ui/Icon';

const WALLET = ['wallet', 'payment', 'wallet_recharge', 'wallet_recharge_refund', 'wallet_credit', 'wallet_debit'];

const BUSINESS_INVITATION = 'business_invitation';

function textOf(notification: AppNotification, key: string): string | null {
  const value = (notification.data as Record<string, unknown> | null)?.[key];
  return typeof value === 'string' && value ? value : null;
}

/**
 * Where a notification opens, as in the app's inbox: the ticket support
 * answered (00732), the chat or the live ride, the wallet, the blog. There is
 * always a place to go, so a press never does nothing.
 */
export function notificationHref(notification: AppNotification): string {
  const type: string = notification.type;
  const ticketId = supportTicketId(notification.data);
  if (ticketId) return `/support/${ticketId}`;
  // Somebody was invited to a business, or said yes to one (00842).
  if (textOf(notification, 'type') === BUSINESS_INVITATION) return '/profile/corporate';
  // A dispute over the person's ride (00865): the ride shows it. A driver answers in his app.
  const dispute = openedDispute(notification.data);
  if (dispute) return dispute.respondent === 'rider' ? `/rides/${dispute.rideId}` : '/';
  const rideId = textOf(notification, 'ride_id');
  // The price of a ride for later (00873): its detail has the question, and the live page knows nothing of it yet.
  if (rideId && isScheduledPriceNotice(notification.data as Record<string, unknown> | null)) return `/rides/${rideId}`;
  if (rideId) return `${type === 'chat' ? '/chat' : '/track'}/${rideId}`;
  if (WALLET.includes(type)) {
    // A gift opens on the movement it announces, whatever came after it (TG-122).
    const transferId = textOf(notification, 'transfer_id');
    return transferId ? `/wallet?gift=${encodeURIComponent(transferId)}` : '/wallet';
  }
  if (type === 'blog' || type === 'news') return '/blog';
  // The campaigns are on the home of /book.
  if (type === 'announcement' || type === 'campaign' || type === 'promo') return '/book';
  return '/';
}

/**
 * By what send-push writes in notifications.type (ride, ride_offer,
 * announcement, blog, promo…) and the older ride_update names.
 */
const ICONS: Record<string, IconName> = {
  ride: 'car',
  ride_offer: 'car',
  ride_matching: 'car',
  ride_update: 'car',
  ride_completed: 'check',
  ride_canceled: 'close',
  scheduled_ride: 'alarm',
  driver_assigned: 'person',
  driver_arriving: 'pin',
  proximity: 'pin',
  promo: 'tag',
  referral_reward: 'gift',
  announcement: 'megaphone',
  campaign: 'megaphone',
  blog: 'document',
  news: 'document',
  chat: 'chat',
  delivery: 'box',
  sos: 'warning',
  dispute_update: 'warning',
  lost_item: 'search',
};

export function notificationIcon(notification: AppNotification): IconName {
  if (supportTicketId(notification.data)) return 'ticket';
  if (textOf(notification, 'type') === BUSINESS_INVITATION) return 'building';
  if (WALLET.includes(notification.type)) return textOf(notification, 'transfer_id') ? 'gift' : 'wallet';
  return ICONS[notification.type] ?? 'bell';
}
