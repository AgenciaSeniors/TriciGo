import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { View, FlatList, Pressable, RefreshControl } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { Button } from '@tricigo/ui/Button';
import { Skeleton } from '@tricigo/ui/Skeleton';
import { useTranslation } from '@tricigo/i18n';
import { notificationService } from '@tricigo/api';
import { colors } from '@tricigo/theme';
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

type InboxFilter = 'all' | 'unread';

/** What a page is read for: one account and one filter. Its rows never show for another (TG-223). */
function inboxView(userId: string, filter: InboxFilter): string {
  return `${userId}:${filter}`;
}

/** A read of this screen that failed, for a view and store session: it shows only while both hold. */
interface ReadFailure {
  view: string;
  session: number;
}

/** A failed refresh or next page, under rows that stay: what failed and a retry. */
function ListNotice({ message, retryLabel, onRetry }: { message: string; retryLabel: string; onRetry: () => void }) {
  return (
    <View
      className="flex-row items-center mx-4 mb-3 px-3 py-2 rounded-xl"
      style={{ backgroundColor: colors.error.light }}
    >
      <Ionicons name="alert-circle-outline" size={18} color={colors.error.dark} />
      <Text variant="caption" className="mx-2" style={{ flex: 1, color: colors.error.dark }}>
        {message}
      </Text>
      <Button title={retryLabel} variant="outline" size="sm" onPress={onRetry} />
    </View>
  );
}

function SkeletonNotification() {
  return (
    <View className="flex-row px-4 py-3.5 items-center">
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

// Only the latest read of the shared inbox can release its loading indicator.
let loadingRead: ReturnType<typeof startInboxRequest> | null = null;

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('driver');
  const profile = useAuthStore((s) => s.user);
  const sessionId = useAuthStore((s) => s.sessionUserId);
  const user = sessionId === undefined || sessionId === profile?.id ? profile : null;
  const pending = useRef<ReturnType<typeof startInboxRequest> | null>(null);
  // A new session generation (another account, or the same one back: A → B pending → A) empties
  // the inbox; it reloads without leaving the screen (TG-164, B2).
  const sessionGeneration = useAuthStore((s) => s.sessionGeneration);
  const {
    notifications, listView, ownerSession, unreadCount, isLoading, setNotifications, appendNotifications,
    markRead, markAllRead, setLoading, setUnreadCount, decrementUnread,
  } = useNotificationStore();

  const [filter, setFilter] = useState<InboxFilter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // The first page and the next one fail apart: a failed next page keeps the refresh notice.
  const [firstFailure, setFirstFailure] = useState<ReadFailure | null>(null);
  const [nextFailure, setNextFailure] = useState<ReadFailure | null>(null);

  // TG-223: every first-page read (mount, focus, filter, session, pull to refresh, Reintentar)
  // takes a new generation, and only a read of the current generation writes the rows, the
  // failure and the loading flag: a slower, older read (another filter, an earlier focus) never
  // replaces a newer result. A next page shares the generation of the first page it continues.
  const generationRef = useRef(0);
  const firstPagePendingRef = useRef(false);
  const appendingRef = useRef(false);
  // Only the inbox the driver is looking at reads and writes the shared list. Another inbox can stay
  // mounted under this one (a notification that opens home pushes a new route), and its reads would
  // land under this one's filter. A new screen mounts focused.
  const focusedRef = useRef(true);

  const fetchNotifications = useCallback(async (reset = false, pull = false) => {
    if (!focusedRef.current) return;
    if (reset) {
      generationRef.current += 1;
      setRefreshing(pull);
      firstPagePendingRef.current = false;
      appendingRef.current = false;
    } else if (firstPagePendingRef.current || appendingRef.current) {
      // No next page while the first one is on its way (no offset yet) or another one is.
      return;
    }
    if (!user?.id) return;
    // The session is another account's whose row still loads: nothing of this user is asked.
    const { sessionUserId } = useAuthStore.getState();
    if (sessionUserId !== undefined && sessionUserId !== user.id) return;
    const generation = generationRef.current;
    const view = inboxView(user.id, filter);
    // Every result below is tied to this account's session: the store drops it after a switch.
    const inbox = startInboxRequest(user.id);
    pending.current = inbox;
    loadingRead = inbox;
    const isCurrent = () => generationRef.current === generation && loadingRead === inbox;
    if (reset) firstPagePendingRef.current = true;
    else appendingRef.current = true;
    // Reading a page again hides its earlier failure until the new answer.
    if (reset) setFirstFailure(null);
    setNextFailure(null);
    setLoading(true, inbox);
    // The badge is optional: a failed or slow count must not hide a received page.
    const request = startUnreadCountRequest(user.id);
    void getDriverUnreadSnapshot(user.id)
      .then((snapshot) => setUnreadCount(snapshot.count, request, snapshot))
      .catch((err) => console.warn('Error fetching unread count:', err));
    try {
      const offset = reset ? 0 : useNotificationStore.getState().notifications.length;
      const data = await notificationService.getInboxNotifications(user.id, {
        unreadOnly: filter === 'unread',
        limit: 20,
        offset,
      });
      if (!isCurrent()) return;
      const applied = reset ? setNotifications(data, inbox, view) : appendNotifications(data, inbox);
      if (applied) setHasMore(data.length === 20);
    } catch (err) {
      console.error('Error fetching notifications:', err);
      // Shown only while this read is the newest one and its account's session holds.
      if (isCurrent() && inboxRequestCurrent(inbox)) {
        (reset ? setFirstFailure : setNextFailure)({ view, session: inbox.session });
      }
    } finally {
      if (isCurrent()) {
        if (reset) firstPagePendingRef.current = false;
        else appendingRef.current = false;
        if (reset) setRefreshing(false);
        loadingRead = null;
        pending.current = null;
        setLoading(false, inbox);
      }
    }
  }, [user?.id, filter, appendNotifications, setLoading, setNotifications, setUnreadCount]);

  useEffect(() => {
    fetchNotifications(true);
  }, [fetchNotifications, sessionGeneration]);

  // Before useRefreshOnFocus: its read on focus needs the screen already marked focused. The
  // cleanup runs when another screen covers this one and when this one closes.
  useFocusEffect(useCallback(() => {
    focusedRef.current = true;
    return () => {
      focusedRef.current = false;
      // What this inbox asked for no longer writes: the screen on top, or the next visit, owns the
      // list, and a page of this filter would land under theirs.
      generationRef.current += 1;
      if (pending.current && pending.current === loadingRead) {
        loadingRead = null;
        setLoading(false, pending.current);
      }
      pending.current = null;
    };
  }, [setLoading]));

  // Stale-on-mount: reload the inbox on focus / app foreground (loop-safe — the
  // hook holds the unstable fetchNotifications in a ref).
  const refetchInbox = useCallback(() => { fetchNotifications(true); }, [fetchNotifications]);
  useRefreshOnFocus(refetchInbox);

  const handleRefresh = () => { void fetchNotifications(true, true); };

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

  const view = user?.id ? inboxView(user.id, filter) : null;
  // The rows in the store are this view's: a first page read for it loaded. Another filter's or
  // another account's stay hidden until this view's own page loads (TG-223).
  const failedHere = (f: ReadFailure | null) => f !== null && f.view === view && f.session === ownerSession;
  const confirmed = view !== null && listView === view && (notifications.length > 0 || unreadCount === 0 || !failedHere(firstFailure));
  const rows = useMemo(() => (confirmed ? notifications : []), [confirmed, notifications]);
  // Nothing of this view loaded and its first page failed: an error, never «Sin notificaciones».
  // The unread count says nothing here: zero unread can still mean read notifications.
  const firstPageFailed = !confirmed && failedHere(firstFailure);
  // A refresh of rows already shown failed: they stay, with a notice.
  const refreshFailed = confirmed && failedHere(firstFailure);
  const nextPageFailed = confirmed && failedHere(nextFailure);
  const retryFirstPage = () => { void fetchNotifications(true); };

  const handleLoadMore = () => {
    // A failed next page waits for its Reintentar: reaching the end again does not ask again.
    if (confirmed && rows.length > 0 && hasMore && !nextPageFailed) {
      fetchNotifications(false);
    }
  };

  // Group notifications by date
  const groupedData = useMemo((): GroupedNotification[] => {
    const filtered = rows;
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
  }, [rows, t]);

  // The bell and this badge use the account total, not just the loaded page.
  const remainingUnread = Math.max(0, unreadCount - rows.filter((n) => !n.read).length);
  // A failed count leaves the total at zero: an unread notification on the page still offers the
  // action (review v5, R2).
  const hasUnread = !!user?.id && (unreadCount > 0 ||
    (listView?.startsWith(user.id + ':') && notifications.some((n) => !n.read)));

  const renderItem = ({ item }: { item: GroupedNotification }) => {
    if (item.type === 'header') {
      return (
        <View className="px-4 pt-4 pb-2">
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
        className="flex-row mx-3 px-3 py-3.5 rounded-xl mb-1"
        style={{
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

  return (
    <Screen bg="lightPrimary" statusBarStyle="dark-content" padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <ScreenHeader
        title={t('notifications.title')}
        onBack={() => router.back()}
        rightAction={
          hasUnread ? (
            <Pressable onPress={handleMarkAllRead} className="px-2" hitSlop={8}>
              <Text variant="caption" style={{ color: colors.brand.orange }} className="font-semibold">
                {t('notifications.mark_all_read')}
              </Text>
            </Pressable>
          ) : undefined
        }
      />

      {/* Filter tabs */}
      <View className="flex-row px-4 pb-3 gap-2">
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
      </View>

      {/* The hint needs a page that loaded: without one the count says nothing about the list. */}
      {confirmed && !isLoading && remainingUnread > 0 && (
        <Text variant="caption" color="secondary" className="px-4 pb-3">
          {t('notifications.more_unread', { count: remainingUnread })}
        </Text>
      )}

      {refreshFailed && (
        <ListNotice
          message={t('notifications.refresh_error', { defaultValue: 'No se pudieron actualizar las notificaciones.' })}
          retryLabel={t('common:retry', { defaultValue: 'Reintentar' })}
          onRetry={retryFirstPage}
        />
      )}

      <FlatList
        data={groupedData}
        keyExtractor={(item, index) =>
          item.type === 'header' ? `header-${index}` : `notif-${item.data.id}`
        }
        renderItem={renderItem}
        ListEmptyComponent={firstPageFailed ? (
          // Inside the list, so pull to refresh still works.
          <ErrorState
            icon="cloud-offline-outline"
            title={t('notifications.load_error_title', { defaultValue: 'No se pudieron cargar las notificaciones' })}
            description={t('notifications.load_error_desc', { defaultValue: 'Revisa tu conexión y vuelve a intentarlo.' })}
            onRetry={retryFirstPage}
          />
        ) : confirmed ? (
          <EmptyState
            icon="notifications-off-outline"
            title={t('notifications.empty')}
            description={t('notifications.empty_desc')}
          />
        ) : (
          // Nothing of this view yet and no failure: its first page is on its way. The skeleton is
          // inside the list, so the filter tabs and pull to refresh stay while it loads.
          <View className="px-4 pt-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <SkeletonNotification key={i} />
            ))}
          </View>
        )}
        ListFooterComponent={nextPageFailed ? (
          <ListNotice
            message={t('notifications.load_more_error', { defaultValue: 'No se pudieron cargar más notificaciones.' })}
            retryLabel={t('common:retry', { defaultValue: 'Reintentar' })}
            onRetry={() => { void fetchNotifications(false); }}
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
