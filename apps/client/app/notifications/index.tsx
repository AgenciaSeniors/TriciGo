import React, { useEffect, useState, useCallback, useRef } from 'react';
import { View, FlatList, Pressable, RefreshControl } from 'react-native';
import { useColorScheme } from 'nativewind';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { NotificationIcon } from '@tricigo/ui/NotificationIcon';
import { useTranslation } from '@tricigo/i18n';
import { notificationService } from '@tricigo/api';
import { colors, SCREEN_GUTTER, SCREEN_HEADER_TOP } from '@tricigo/theme';
import { logger, formatTimestamp, triggerHaptic } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { fleetUpdateRoute } from '@/utils/fleetPush';
import { completedRideBody } from '@/utils/completedRideBody';
import { openSupportPanelLink } from '@/utils/supportPanel';
import { supportTicketRoute } from '@tricigo/utils/supportTicketPush';
import { riderDisputeRoute } from '@tricigo/utils/disputePush';
import { walletNotificationRoute } from '@/utils/walletPush';
import { useNotificationStore } from '@/stores/notification.store';
import { askAfterReads, refreshHomeBadge } from '@/lib/notificationReads';
import type { AppNotification } from '@tricigo/types';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';

const MIN_TOUCH = 44;

function timeAgo(dateStr: string): string {
  return formatTimestamp(dateStr, 'relative');
}

/** The list and its number on Home are shared by the whole app: an answer for an account that left must not reach them. */
const isSignedIn = (userId: string) => useAuthStore.getState().user?.id === userId;

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('rider');
  // NativeWind's, as the page's own classes: react-native's can answer differently (TG-358).
  const scheme = useColorScheme().colorScheme === 'dark' ? 'dark' : 'light';
  const user = useAuthStore((s) => s.user);
  const {
    notifications, isLoading, setNotifications, appendNotifications,
    markRead, markAllRead, setLoading,
  } = useNotificationStore();

  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  // The read number of the page request in flight, or null. The lock belongs to
  // that read only: a refresh that replaces it (a newer number) frees the next
  // scroll, and the stale page's answer never clears a newer page's lock.
  const pageInFlight = useRef<number | null>(null);
  // TG-219: a failed read is not an empty inbox. Set when the last reset read
  // failed: with no rows the screen offers a retry instead of «Sin
  // notificaciones»; with rows it keeps them and shows a retry row above them.
  // It never blocks pagination; the next successful read clears it.
  const [loadError, setLoadError] = useState(false);
  // TG-220: whether the person has any notice at all, learned from a successful
  // read. The «No leídas» read replaces the list, so the list alone cannot tell
  // «you are caught up» from «you have nothing».
  const [hasAnyNotice, setHasAnyNotice] = useState(false);
  // TG-221: only the latest read may touch the list, the loading flag or the
  // pagination. Each read takes a number; an answer whose number is no longer
  // the latest (the filter changed, a refresh started) is dropped.
  const requestSeq = useRef(0);
  // TG-264: the read number of the reset (refresh, focus, filter) that owns the
  // list, or null. Set before any await, in a ref: an end-of-list callback from
  // the render before the reset still sees loading as false and must not read a
  // page over it. A newer reset takes over; only the owner clears it.
  const resetOwner = useRef<number | null>(null);
  // The list belongs to the whole app: a page closed with a read on its way does not write over the next one.
  useEffect(() => () => { requestSeq.current += 1; }, []);

  const fetchNotifications = useCallback(async (reset = false) => {
    const userId = user?.id;
    if (!userId) return;
    const requestId = ++requestSeq.current;
    const isCurrent = () => requestSeq.current === requestId && isSignedIn(userId);
    if (reset) resetOwner.current = requestId;
    else pageInFlight.current = requestId;
    setLoading(true);
    if (reset) setLoadError(false);
    try {
      await askAfterReads(() => {
        // The next page starts after the last notice on screen: a count skipped or repeated some when
        // others arrived, or were read, between two pages, and a whole page of new ones hid the old ones.
        const last = useNotificationStore.getState().notifications.at(-1);
        return notificationService.getInboxNotifications(userId, {
          unreadOnly: filter === 'unread',
          limit: 20,
          before: reset ? undefined : last,
        });
      }, isCurrent, (data) => {
        setLoadError(false);
        if (reset) {
          setNotifications(data);
        } else {
          appendNotifications(data);
        }
        setHasMore(data.length === 20);
        if (data.length > 0) {
          setHasAnyNotice(true);
        } else if (reset && filter === 'all') {
          setHasAnyNotice(false);
        }
      });
    } catch (err) {
      if (!isCurrent()) return;
      logger.error('Error fetching notifications', { error: String(err) });
      if (reset) {
        setLoadError(true);
      } else {
        Toast.show({ type: 'error', text1: t('notifications.load_error_title') });
      }
    } finally {
      if (pageInFlight.current === requestId) pageInFlight.current = null;
      if (resetOwner.current === requestId) resetOwner.current = null;
      if (isCurrent()) setLoading(false);
    }
  }, [user?.id, filter, t]);

  useEffect(() => {
    fetchNotifications(true);
  }, [user?.id, filter]);

  // Stale-on-mount: reload the inbox on focus / app foreground — a new
  // notification should appear without a full restart. (fetchNotifications is an
  // unstable callback; useRefreshOnFocus holds it in a ref so this is loop-safe.)
  // A notice opens once per visit: two quick taps stacked its screen twice.
  const opening = useRef(false);
  const refetchInbox = useCallback(() => {
    opening.current = false;
    fetchNotifications(true);
  }, [fetchNotifications]);
  useRefreshOnFocus(refetchInbox);

  /** The number on Home, as the server has it now. Without an answer it stays as it was. */
  const refreshBadge = (userId: string) => {
    refreshHomeBadge(userId).catch((err) => {
      logger.warn('[Inbox] Could not read the unread count', { error: String(err) });
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    // On its own: the gesture ends with the list.
    if (user?.id) refreshBadge(user.id);
    await fetchNotifications(true);
    setRefreshing(false);
  };

  // The account whose notices are being marked: the ref stops a second tap at
  // once, the state shows it.
  const markingFor = useRef<string | null>(null);
  const [markingShown, setMarkingShown] = useState<string | null>(null);
  const marking = !!user?.id && markingShown === user.id;
  const handleMarkAllRead = async () => {
    const userId = user?.id;
    if (!userId || markingFor.current === userId) return;
    markingFor.current = userId;
    setMarkingShown(userId);
    try {
      await notificationService.markAllAsRead(userId);
      if (!isSignedIn(userId)) return;
      markAllRead();
      // One that arrived meanwhile is still unread on the server.
      refreshBadge(userId);
      // UX: silent "everything marked read" left the user wondering
      // if it actually did anything. A light haptic + toast closes
      // the action loop, same pattern as R5/R6.
      triggerHaptic('light');
      Toast.show({
        type: 'success',
        text1: t('notifications.mark_all_read_toast', { defaultValue: 'Todas marcadas como leídas' }),
        visibilityTime: 2000,
      });
    } catch (err) {
      logger.error('Error marking all as read', { error: String(err) });
      if (isSignedIn(userId)) {
        Toast.show({ type: 'error', text1: t('errors.generic', { ns: 'common', defaultValue: 'Algo salió mal. Inténtalo de nuevo.' }) });
      }
    } finally {
      if (markingFor.current === userId) markingFor.current = null;
      setMarkingShown((shown) => (shown === userId ? null : shown));
    }
  };

  const handleTap = (notif: AppNotification) => {
    if (opening.current) return;
    opening.current = true;
    triggerHaptic('light');
    if (!notif.read) {
      // Best effort and on its own: the notice waited for this answer to open,
      // up to 30 s on a slow network with nothing on screen. Home may have
      // counted before or after it, so its number is asked again.
      const userId = user?.id;
      notificationService.markAsRead(notif.id).then(() => {
        if (!userId || !isSignedIn(userId)) return;
        markRead(notif.id);
        refreshBadge(userId);
      }).catch(() => {});
    }

    // Deep link based on notification data / category.
    const data = notif.data as Record<string, string> | null;
    // A support alert sent to an operator: open the ride in the panel. It carries a ride_id that
    // is not this person's ride, so it must not reach the ride screen below.
    if (openSupportPanelLink(data)) {
      // The browser opens over the app: this screen may never lose the focus, so it answers again on its own.
      setTimeout(() => { opening.current = false; }, 1_000);
      return;
    }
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
    // Somebody opened a dispute over the person's ride (00865): open the ride, which shows it.
    const disputeRoute = riderDisputeRoute(data);
    if (disputeRoute) {
      router.push(disputeRoute);
      return;
    }
    // Chat notifications carry ride_id but must open the conversation, not
    // the ride screen (matches the OS push-tap handler).
    if (((notif.type as string) === 'chat' || data?.type === 'chat') && data?.ride_id) {
      router.push(`/chat/${data.ride_id}`);
      return;
    }
    // Moto Deportiva "ya está disponible" notice: open home/selection.
    if (data?.content_type === 'moto_deportiva') {
      router.push('/(tabs)');
      return;
    }
    if (data?.ride_id) {
      router.push(`/ride/${data.ride_id}`);
      return;
    }
    if (['wallet', 'payment', 'wallet_recharge', 'wallet_recharge_refund', 'wallet_credit', 'wallet_debit'].includes(notif.type)) {
      router.push(walletNotificationRoute(data));
    } else {
      // Content (promo/announcement/blog/news) + fallback open home.
      router.push('/(tabs)');
    }
  };

  const handleLoadMore = () => {
    // A page lock taken by a read that a refresh has since replaced no longer counts.
    const pageBusy = pageInFlight.current !== null && pageInFlight.current === requestSeq.current;
    // A reset in flight owns the list: no page is read over it.
    if (resetOwner.current !== null) return;
    if (!isLoading && hasMore && !pageBusy) {
      fetchNotifications(false);
    }
  };

  const retryInbox = () => { triggerHaptic('light'); fetchNotifications(true); };

  const filtered = filter === 'unread'
    ? notifications.filter(n => !n.read)
    : notifications;
  // UX / cleanup: the sections memo that grouped notifications by
  // "Hoy / Ayer / Antes" was computed on every render but never
  // consumed — the FlatList below rendered the flat array. Removed to
  // stop paying the allocation + keep the component honest. If/when
  // date separators ship, wire them through a SectionList instead.

  const renderItem = ({ item }: { item: AppNotification }) => {
    // TG-102: the amount of a completed ride comes from the row's data (TriciCoin or CUP), shared
    // by the visible text and the accessible label.
    const body = completedRideBody(item.type, item.body, item.data);
    return (
      <Pressable
        onPress={() => handleTap(item)}
        className={`flex-row py-3 border-b border-neutral-100 dark:border-cuban-dark-border ${!item.read ? 'bg-orange-50/50 dark:bg-orange-950/30' : ''}`}
        style={{ paddingHorizontal: SCREEN_GUTTER }}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}: ${body}`}
        // The orange dot, for whoever does not see it. Empty and not undefined: without the
        // text, Android keeps saying «No leída» on a row that was read.
        aria-valuetext={item.read ? '' : t('notifications.unread_one')}
      >
        <View className="mr-3">
          <NotificationIcon notification={item} scheme={scheme} />
        </View>
        <View className="flex-1 mr-2">
          {/* An unread notice is heavier and has a dot: its colour alone does not say it. */}
          <Text
            variant="bodySmall"
            className={!item.read ? 'text-neutral-900 dark:text-neutral-100' : 'text-neutral-600 dark:text-neutral-400'}
            style={{ fontWeight: item.read ? '400' : '600' }}
          >
            {item.title}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={2}>
            {body}
          </Text>
        </View>
        <View className="items-end">
          <Text variant="caption" color="tertiary">{timeAgo(item.created_at)}</Text>
          {!item.read && (
            <View testID="unread-dot" className="w-2 h-2 rounded-full bg-primary-500 mt-1" />
          )}
        </View>
      </Pressable>
    );
  };

  return (
    <Screen bg="cuban" padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      {/* The rows run edge to edge; the header, the filters and what each row says keep the page's margin (TG-104, D26). */}
      <View style={{ paddingHorizontal: SCREEN_GUTTER, paddingTop: SCREEN_HEADER_TOP }}>
        <ScreenHeader title={t('notifications.title')} onBack={() => router.back()} />
      </View>

      {/* Filter tabs, and beside them the action for the unread notices: next to
          the title it left no room for either at 360 dp. With large text it goes
          below the tabs. The negative margin takes back what the 44 dp targets
          add above the pills. */}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          columnGap: 8,
          paddingHorizontal: SCREEN_GUTTER,
          marginTop: -8,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {(['all', 'unread'] as const).map((f) => (
            <Pressable
              key={f}
              onPress={() => {
                if (filter !== f) triggerHaptic('light');
                setFilter(f);
              }}
              accessibilityRole="button"
              aria-selected={filter === f}
              style={{ minHeight: MIN_TOUCH, minWidth: MIN_TOUCH, justifyContent: 'center' }}
            >
              <View
                className={`px-3 py-1.5 rounded-full items-center ${
                  filter === f ? 'bg-primary-500' : 'bg-neutral-100 dark:bg-cuban-dark-elev1'
                }`}
              >
                <Text
                  variant="caption"
                  className={`font-medium ${filter === f ? 'text-white' : 'text-neutral-600 dark:text-neutral-400'}`}
                >
                  {t(`notifications.${f}`)}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
        {/* UX: only with something to mark. Without it the tap did nothing
            visible, because the server had nothing to mark. */}
        {notifications.some((n) => !n.read) && (
          <Pressable
            onPress={handleMarkAllRead}
            disabled={marking}
            aria-busy={marking}
            accessibilityRole="button"
            accessibilityLabel={t('notifications.mark_all_read')}
            style={{ minHeight: MIN_TOUCH, justifyContent: 'center', opacity: marking ? 0.5 : 1 }}
          >
            <Text variant="caption" color="primary" className="font-semibold">
              {t('notifications.mark_all_read')}
            </Text>
          </Pressable>
        )}
      </View>

      {isLoading && filtered.length === 0 ? (
        <View className="pt-2" style={{ paddingHorizontal: SCREEN_GUTTER }}>
          {Array.from({ length: 6 }).map((_, i) => (
            <SkeletonListItem key={i} />
          ))}
        </View>
      ) : filtered.length === 0 && loadError ? (
        <ErrorState
          icon="cloud-offline-outline"
          title={t('notifications.load_error_title')}
          description={t('notifications.load_error_desc')}
          onRetry={retryInbox}
        />
      ) : filtered.length === 0 && !isLoading ? (
        /* UX: the same empty state fired whether the user had zero
             notifications or had filtered to "unread" while being fully
             caught up. Those are very different moods — reframe the
             "caught up" case as a positive instead of "sin
             notificaciones". Falls back to the generic copy when
             filter='all'. */
        filter === 'unread' && (hasAnyNotice || notifications.length > 0) ? (
          <EmptyState
            icon="checkmark-done-circle-outline"
            title={t('notifications.all_caught_up_title', { defaultValue: 'Todo al día' })}
            description={t('notifications.all_caught_up_desc', { defaultValue: 'No tienes notificaciones sin leer.' })}
            action={{
              label: t('notifications.show_all', { defaultValue: 'Ver todas' }),
              onPress: () => { triggerHaptic('light'); setFilter('all'); },
            }}
          />
        ) : (
          <EmptyState
            icon="notifications-off-outline"
            title={t('notifications.empty')}
            description={t('notifications.empty_desc')}
          />
        )
      ) : (
        <FlatList
          data={filtered}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          ListHeaderComponent={loadError ? (
            /* A refresh failed while rows were on screen: keep them, say so and
               offer the same retry as the full error state. */
            <View
              className="flex-row items-center mb-2 pl-3 rounded-xl bg-red-50 dark:bg-red-950/40"
              style={{ marginHorizontal: SCREEN_GUTTER }}
              accessibilityRole="alert"
            >
              <Text variant="caption" className="flex-1 mr-2 text-red-800 dark:text-red-200">
                {t('notifications.load_error_title')}
              </Text>
              <Pressable
                onPress={retryInbox}
                accessibilityRole="button"
                style={{ minHeight: MIN_TOUCH, justifyContent: 'center', paddingHorizontal: 12 }}
              >
                <Text variant="caption" color="primary" className="font-semibold">
                  {t('retry', { ns: 'common' })}
                </Text>
              </Pressable>
            </View>
          ) : null}
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={colors.brand.orange} />
          }
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.3}
          contentContainerStyle={{ paddingBottom: 40 + insets.bottom }}
        />
      )}
    </Screen>
  );
}
