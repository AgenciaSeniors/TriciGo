import { beforeEach, describe, expect, it } from 'vitest';
import type { AppNotification } from '@tricigo/types';
import { installFakeSupabase, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { countsTowardHomeBadge, getHomeBadgeCount } from '@/lib/notificationBadge';
import { useNotificationStore } from '@/stores/notification.store';

const USER_ID = '11111111-1111-4111-8111-111111111111';
function notification(id: string, type: string, data: Record<string, unknown> | null = null): AppNotification {
  // Production categories include ride/chat/proximity; the legacy union predates them.
  return { id, user_id: USER_ID, type, data, read: false, title: 'Notice', body: '', created_at: '2026-12-12T12:00:00Z' } as AppNotification;
}
const TRIP_NOTICES = [
  notification('1', 'ride', { status: 'accepted' }),
  notification('2', 'ride', { status: 'driver_en_route' }),
  notification('3', 'proximity', { ride_id: 'trip', event: 'driver_nearby' }),
  notification('4', 'ride_updates', { ride_id: 'trip', event: 'approaching_pickup' }),
  notification('5', 'ride', { status: 'arrived_at_pickup' }),
  notification('6', 'ride', { status: 'in_progress' }),
  notification('7', 'proximity', { ride_id: 'trip', event: 'approaching_destination' }),
  notification('8', 'ride', { status: 'arrived_at_destination' }),
  notification('9', 'ride', { status: 'canceled' }),
  notification('10', 'ride', { status: 'completed', final_fare_cup: 1250 }),
];
let backend: FakeSupabase;
beforeEach(() => {
  backend = installFakeSupabase();
  useNotificationStore.getState().reset();
});

describe('Home notification badge (TG-88)', () => {
  it('ten unread ride notices leave exactly four on Home and all ten in the list', () => {
    useNotificationStore.getState().setNotifications(TRIP_NOTICES);
    for (const notice of TRIP_NOTICES) useNotificationStore.getState().incrementUnread(notice);
    expect(useNotificationStore.getState().unreadCount).toBe(4);
    expect(useNotificationStore.getState().notifications).toHaveLength(10);
    expect(TRIP_NOTICES.filter(countsTowardHomeBadge).map((n) => n.id)).toEqual(['1', '5', '9', '10']);
  });

  it('a promotion and a message each still add one', () => {
    useNotificationStore.getState().incrementUnread(notification('promo', 'promo'));
    expect(useNotificationStore.getState().unreadCount).toBe(1);
    useNotificationStore.getState().incrementUnread(notification('chat', 'chat'));
    expect(useNotificationStore.getState().unreadCount).toBe(2);
  });

  it('reading intermediate steps changes the inbox, without subtracting milestones', () => {
    useNotificationStore.getState().setNotifications(TRIP_NOTICES);
    useNotificationStore.getState().setUnreadCount(4);
    useNotificationStore.getState().markRead('2');
    expect(useNotificationStore.getState().unreadCount).toBe(4);
    expect(useNotificationStore.getState().notifications.find((n) => n.id === '2')?.read).toBe(true);
    useNotificationStore.getState().markRead('1');
    expect(useNotificationStore.getState().unreadCount).toBe(3);
    useNotificationStore.getState().markRead('1');
    expect(useNotificationStore.getState().unreadCount).toBe(3);
    useNotificationStore.getState().markAllRead();
    expect(useNotificationStore.getState().unreadCount).toBe(0);
    expect(useNotificationStore.getState().notifications.every((n) => n.read)).toBe(true);
  });

  it('does not add an already read milestone received in realtime', () => {
    useNotificationStore.getState().incrementUnread({ ...TRIP_NOTICES[0]!, read: true });
    expect(useNotificationStore.getState().unreadCount).toBe(0);
  });

  it('loads a filtered exact count independently of inbox pagination', async () => {
    backend.onPath('/rest/v1/notifications', (req) => {
      const params = new URL(req.path, 'https://example.invalid').searchParams;
      expect(req.method).toBe('HEAD');
      expect(params.get('user_id')).toBe('eq.' + USER_ID);
      expect(params.get('read')).toBe('eq.false');
      expect(params.get('or')).toBe('(type.not.in.(ride,ride_update,ride_updates,proximity,ride_matching),and(type.in.(ride,ride_update),data->>status.in.(accepted,arrived_at_pickup,canceled,completed)))');
      expect(params.has('limit')).toBe(false);
      return new Response(null, { status: 200, headers: { 'content-range': '0-3/4' } });
    });
    expect(await getHomeBadgeCount(USER_ID)).toBe(4);
  });
});
