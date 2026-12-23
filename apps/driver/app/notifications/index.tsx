import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { View, FlatList, Pressable, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { Skeleton } from '@tricigo/ui/Skeleton';
import { useTranslation } from '@tricigo/i18n';
import { notificationService } from '@tricigo/api';
import { colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { Ionicons } from '@expo/vector-icons';
import { useAuthStore } from '@/stores/auth.store';
import { getDriverUnreadSnapshot } from '@/services/unreadSnapshot';
import { inboxRequestCurrent, startInboxRequest, startUnreadCountRequest, useNotificationStore } from '@/stores/notification.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { fleetUpdateRoute } from '@/utils/fleetPush';
import { openSupportPanelLink } from '@/utils/supportPanel';
import { supportTicketRoute } from '@tricigo/utils/supportTicketPush';
import { notificationDayGroup, notificationTimeAgo } from '@/utils/notificationTime';
import type { AppNotification } from '@tricigo/types';

// Keyed by the real notification categories send-push writes to
// notifications.type (ride, ride_offer, announcement, blog, promo…), NOT
// the legacy NotificationType enum — otherwise every real notification fell
// back to the generic 'system' icon. Unknown types still fall back below.
const ICON_MAP: Record<string, { name: keyof typeof Ionicons.glyphMap; color: string }> = {
  ride: { name: 'car', color: colors.brand.orange },
  ride_offer: { name: 'car', color: colors.brand.orange },
  ride_matching: { name: 'search', color: colors.brand.orange },
  proximity: { name: 'navigate', color: '#2563eb' },
  chat: { name: 'chatbubble', color: '#2563eb' },
  payment: { name: 'card', color: '#16a34a' },
  wallet_recharge: { name: 'arrow-down-circle', color: '#16a34a' },
  wallet_recharge_refund: { name: 'arrow-undo', color: colors.brand.orange },
  wallet_credit: { name: 'arrow-down-circle', color: '#16a34a' },
  wallet_debit: { name: 'arrow-up-circle', color: '#dc2626' },
  lost_item: { name: 'search', color: colors.brand.orange },
  dispute_update: { name: 'alert-circle', color: '#ea580c' },
  scheduled_ride: { name: 'calendar', color: '#2563eb' },
  sos: { name: 'warning', color: '#dc2626' },
  delivery: { name: 'cube', color: colors.brand.orange },
  announcement: { name: 'megaphone', color: '#7c3aed' },
  blog: { name: 'newspaper', color: '#2563eb' },
  news: { name: 'newspaper', color: '#2563eb' },
  promo: { name: 'gift', color: '#7c3aed' },
  campaign: { name: 'megaphone', color: '#7c3aed' },
  system: { name: 'information-circle', color: '#6b7280' },
};

// Defensive fallback for any category not in the map above. The driver
// tsconfig has noUncheckedIndexedAccess, so the lookup is T | undefined.
const FALLBACK_ICON: { name: keyof typeof Ionicons.glyphMap; color: string } = {
  name: 'information-circle',
  color: '#6b7280',
};

// The day headers follow the calendar day in Cuba, not the phone's (TG-102).
function getDateGroup(dateStr: string, t: (key: string, opts?: Record<string, unknown>) => string): string {
  const group = notificationDayGroup(dateStr);
  if (group === 'today') return t('notifications.today', { defaultValue: 'Hoy' });
  if (group === 'yesterday') return t('notifications.yesterday', { defaultValue: 'Ayer' });
  return t('notifications.older', { defaultValue: 'Anteriores' });
}

type GroupedNotification = { type: 'header'; title: string } | { type: 'item'; data: AppNotification };

function SkeletonNotification() {
  return (
    <View className="flex-row py-3.5 items-center">
      <View className="mr-3">
        <Skeleton width={40} height={40} borderRadius={20} style={{ backgroundColor: colors.neutral[200] }} />
      </View>
      <View className="flex-1">
        <Skeleton width="70%" height={14} className="mb-2" style={{ backgroundColor: colors.neutral[200] }} />
        <Skeleton width="90%" height={11} style={{ backgroundColor: colors.neutral[200] }} />
      </View>
      <Skeleton width={24} height={10} style={{ backgroundColor: colors.neutral[200] }} />
    </View>
  );
}

// The page is fixed light (Screen bg="lightPrimary"), so the header is `onLight`:
// with the dark theme saved its title was 1.09:1 on it (TG-104).
const HEADER_BOX = { paddingTop: SCREEN_HEADER_TOP, paddingHorizontal: SCREEN_GUTTER } as const;
// "Mark all read" ends on the right gutter and wraps before it pushes a filter.
const MARK_ALL = { marginLeft: 'auto', flexShrink: 1, paddingVertical: 8 } as const;

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const user = useAuthStore((s) => s.user);
  // A new session generation (another account, or the same one back: A → B pending → A) empties
  // the inbox; it reloads without leaving the screen (TG-164, B2).
  const sessionGeneration = useAuthStore((s) => s.sessionGeneration);
  const {
    notifications, unreadCount, isLoading, setNotifications, appendNotifications,
    markRead, markAllRead, setLoading, setUnreadCount, decrementUnread,
  } = useNotificationStore();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  const fetchNotifications = useCallback(async (reset = false) => {
    if (!user?.id) return;
    // The session is another account's whose row still loads: nothing of this user is asked.
    const { sessionUserId } = useAuthStore.getState();
    if (sessionUserId !== undefined && sessionUserId !== user.id) return;
    // Every result below is tied to this account's session: the store drops it after a switch.
    const inbox = startInboxRequest(user.id);
    setLoading(true, inbox);
    // The badge is optional: a failed or slow count must not hide a received page.
    const request = startUnreadCountRequest(user.id);
    void getDriverUnreadSnapshot(user.id)
      .then((snapshot) => setUnreadCount(snapshot.count, request, snapshot))
      .catch((err) => console.warn('Error fetching unread count:', err));
    try {
      const offset = reset ? 0 : notifications.length;
      const data = await notificationService.getInboxNotifications(user.id, {
        unreadOnly: filter === 'unread',
        limit: 20,
        offset,
      });
      const applied = reset ? setNotifications(data, inbox) : appendNotifications(data, inbox);
      if (applied) setHasMore(data.length === 20);
    } catch (err) {
      console.error('Error fetching notifications:', err);
    } finally {
      setLoading(false, inbox);
    }
  }, [user?.id, filter, notifications.length]);

  useEffect(() => {
    fetchNotifications(true);
  }, [user?.id, filter, sessionGeneration]);

  // Stale-on-mount: reload the inbox on focus / app foreground (loop-safe — the
  // hook holds the unstable fetchNotifications in a ref).
  const refetchInbox = useCallback(() => { fetchNotifications(true); }, [fetchNotifications]);
  useRefreshOnFocus(refetchInbox);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchNotifications(true);
    setRefreshing(false);
  };

  const handleMarkAllRead = async () => {
    if (!user?.id) return;
    const inbox = startInboxRequest(user.id);
    try {
      await notificationService.markAllAsRead(user.id);
      markAllRead(inbox);
    } catch (err) {
      console.error('Error marking all as read:', err);
    }
  };

  const handleTap = async (notif: AppNotification) => {
    if (!notif.read && user?.id) {
      const inbox = startInboxRequest(user.id);
      try {
        await notificationService.markAsRead(notif.id);
        markRead(notif.id, inbox);
        decrementUnread(1, inbox);
      } catch { /* best effort */ }
      // Another account may have signed in while the confirmation was on its way: whatever it
      // says, this notification no longer opens anything (review cycle 2, R1).
      if (!inboxRequestCurrent(inbox)) return;
    }

    // Deep link based on notification data / category.
    const data = notif.data as Record<string, string> | null;
    // A support alert sent to an operator: open the ride in the panel. It carries a ride_id that
    // is not this person's trip, so it must not reach the trip screen below.
    if (openSupportPanelLink(data)) return;
    // Fleet changes are stored as `system`: only data.type tells them apart.
    const fleetRoute = fleetUpdateRoute(data);
    if (fleetRoute) {
      router.push(fleetRoute);
      return;
    }
    // Support answered the person's ticket or changed its status (00732): open the ticket.
    const ticketRoute = supportTicketRoute(data);
    if (ticketRoute) {
      router.push(ticketRoute);
      return;
    }
    // Chat notifications carry ride_id but must open the conversation, not
    // the trip screen (matches the OS push-tap handler).
    if (((notif.type as string) === 'chat' || data?.type === 'chat') && data?.ride_id) {
      router.push(`/chat/${data.ride_id}`);
      return;
    }
    if (data?.ride_id) {
      router.push(`/trip/${data.ride_id}`);
      return;
    }
    // Balance events (gift/recharge/credit/debit) open the Wallet tab where
    // the new balance + transaction show; 'payment' is a ride-earning event
    // and stays on Earnings.
    if (['wallet', 'wallet_recharge', 'wallet_recharge_refund', 'wallet_credit', 'wallet_debit'].includes(notif.type)) {
      router.push('/(tabs)/wallet');
    } else if ((notif.type as string) === 'payment') {
      router.push('/(tabs)/earnings');
    } else {
      // Content (promo/announcement/blog/news) + fallback open home.
      router.push('/(tabs)');
    }
  };

  const handleLoadMore = () => {
    if (!isLoading && hasMore) {
      fetchNotifications(false);
    }
  };

  // Group notifications by date
  const groupedData = useMemo((): GroupedNotification[] => {
    const filtered = notifications;
    if (filtered.length === 0) return [];

    const groups: GroupedNotification[] = [];
    let lastGroup = '';

    for (const notif of filtered) {
      const group = getDateGroup(notif.created_at, t);
      if (group !== lastGroup) {
        groups.push({ type: 'header', title: group });
        lastGroup = group;
      }
      groups.push({ type: 'item', data: notif });
    }

    return groups;
  }, [notifications, t]);

  // The bell and this badge use the account total, not just the loaded page.
  const remainingUnread = Math.max(0, unreadCount - notifications.filter((n) => !n.read).length);
  // A failed count leaves the total at zero: an unread notification on the page still offers the
  // action (review v5, R2).
  const hasUnread = unreadCount > 0 || notifications.some((n) => !n.read);

  const renderItem = ({ item }: { item: GroupedNotification }) => {
    if (item.type === 'header') {
      return (
        <View className="pt-4 pb-2" style={{ paddingHorizontal: SCREEN_GUTTER }}>
          <Text variant="caption" style={{ color: colors.neutral[500] }} className="uppercase tracking-wider font-semibold">
            {item.title}
          </Text>
        </View>
      );
    }

    const notif = item.data;
    const icon = ICON_MAP[notif.type] ?? FALLBACK_ICON;

    return (
      <Pressable
        onPress={() => handleTap(notif)}
        className="flex-row px-3 py-3.5 rounded-xl mb-1"
        style={{
          marginHorizontal: SCREEN_GUTTER,
          backgroundColor: !notif.read ? '#FFFFFF' : 'transparent',
          borderWidth: !notif.read ? 1 : 0,
          borderColor: !notif.read ? '#E2E8F0' : 'transparent',
        }}
        accessibilityRole="button"
        accessibilityLabel={`${notif.title}: ${notif.body}`}
      >
        <View
          className="w-10 h-10 rounded-xl items-center justify-center mr-3"
          style={{ backgroundColor: icon.color + '18' }}
        >
          <Ionicons name={icon.name} size={20} color={icon.color} />
        </View>
        <View className="flex-1 mr-2">
          <Text
            variant="bodySmall"
            style={{ color: !notif.read ? colors.neutral[900] : colors.neutral[500], fontWeight: !notif.read ? '600' : '400' }}
          >
            {notif.title}
          </Text>
          <Text
            variant="caption"
            style={{ color: colors.neutral[500] }}
            numberOfLines={2}
            className="mt-0.5"
          >
            {notif.body}
          </Text>
        </View>
        <View className="items-end pt-0.5">
          <Text variant="caption" style={{ color: colors.neutral[600] }}>
            {notificationTimeAgo(notif.created_at, t)}
          </Text>
          {!notif.read && (
            <View
              className="w-2 h-2 rounded-full mt-2"
              style={{ backgroundColor: colors.brand.orange }}
            />
          )}
        </View>
      </Pressable>
    );
  };

  // Skeleton loading state
  if (isLoading && notifications.length === 0) {
    return (
      <Screen bg="lightPrimary" statusBarStyle="dark-content" padded={false}>
        <View style={HEADER_BOX}>
          <ScreenHeader title={t('notifications.title')} onBack={() => router.back()} onLight />
        </View>
        <View className="pt-2" style={{ paddingHorizontal: SCREEN_GUTTER }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonNotification key={i} />
          ))}
        </View>
      </Screen>
    );
  }

  return (
    <Screen bg="lightPrimary" statusBarStyle="dark-content" padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={HEADER_BOX}>
        <ScreenHeader title={t('notifications.title')} onBack={() => router.back()} onLight />
      </View>

      {/* Filter tabs, with "mark all read" at the end of the row: beside the title it did
          not fit at 320 dp and broke the title in the middle of its only word (TG-104). */}
      <View className="flex-row items-center pb-3 gap-2" style={{ paddingHorizontal: SCREEN_GUTTER }}>
        {(['all', 'unread'] as const).map((f) => {
          const isActive = filter === f;
          return (
            <Pressable
              key={f}
              onPress={() => setFilter(f)}
              className="px-4 py-2 rounded-full flex-row items-center gap-1.5"
              style={{
                backgroundColor: isActive ? colors.brand.orange : '#FFFFFF',
                borderWidth: 1,
                borderColor: isActive ? colors.brand.orange : '#E2E8F0',
              }}
            >
              <Text
                variant="caption"
                style={{ color: isActive ? '#FFFFFF' : colors.neutral[600], fontWeight: '600' }}
              >
                {t(`notifications.${f}`)}
              </Text>
              {f === 'unread' && unreadCount > 0 && (
                <View
                  className="min-w-[18px] h-[18px] rounded-full items-center justify-center px-1"
                  style={{ backgroundColor: isActive ? 'rgba(255,255,255,0.25)' : colors.brand.orange }}
                >
                  <Text variant="badge" style={{ color: '#FFFFFF', fontSize: 10 }}>
                    {unreadCount > 99 ? '99+' : String(unreadCount)}
                  </Text>
                </View>
              )}
            </Pressable>
          );
        })}
        {hasUnread && (
          <Pressable onPress={handleMarkAllRead} accessibilityRole="button" hitSlop={8} style={MARK_ALL}>
            <Text variant="caption" style={{ color: colors.brand.orange }} className="font-semibold text-right">
              {t('notifications.mark_all_read')}
            </Text>
          </Pressable>
        )}
      </View>

      {!isLoading && remainingUnread > 0 && (
        <Text variant="caption" color="secondary" className="pb-3" style={{ paddingHorizontal: SCREEN_GUTTER }}>
          {t('notifications.more_unread', { count: remainingUnread })}
        </Text>
      )}

      <FlatList
        data={groupedData}
        keyExtractor={(item, index) =>
          item.type === 'header' ? `header-${index}` : `notif-${item.data.id}`
        }
        renderItem={renderItem}
        ListEmptyComponent={!isLoading ? (
          <EmptyState
            icon="notifications-off-outline"
            title={t('notifications.empty')}
            description={t('notifications.empty_desc')}
          />
        ) : null}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.brand.orange} />
        }
        alwaysBounceVertical
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.3}
        contentContainerStyle={{ paddingBottom: 40 + insets.bottom, flexGrow: 1 }}
      />
    </Screen>
  );
}
