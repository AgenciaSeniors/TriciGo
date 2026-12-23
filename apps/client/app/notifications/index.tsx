import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { View, FlatList, Pressable, RefreshControl, useColorScheme } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { Screen, SCREEN_EDGES_NO_BOTTOM } from '@tricigo/ui/Screen';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@tricigo/ui/Text';
import { ScreenHeader } from '@tricigo/ui/ScreenHeader';
import { EmptyState } from '@tricigo/ui/EmptyState';
import { ErrorState } from '@tricigo/ui/ErrorState';
import { useTranslation } from '@tricigo/i18n';
import { notificationService } from '@tricigo/api';
import { colors, spacing } from '@tricigo/theme';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { logger, formatTimestamp, triggerHaptic } from '@tricigo/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';
import { fleetUpdateRoute } from '@/utils/fleetPush';
import { openSupportPanelLink } from '@/utils/supportPanel';
import { supportTicketRoute } from '@tricigo/utils/supportTicketPush';
import { walletNotificationRoute } from '@/utils/walletPush';
import { useNotificationStore } from '@/stores/notification.store';
import { askAfterReads, refreshHomeBadge } from '@/lib/notificationReads';
import type { AppNotification } from '@tricigo/types';
import { SkeletonListItem } from '@tricigo/ui/Skeleton';

// Keyed by the real notification categories send-push writes to
// notifications.type (ride, ride_offer, announcement, blog, promo…), NOT
// the legacy NotificationType enum — otherwise every real notification fell
// back to the generic 'system' icon. Unknown types still fall back below.
// Ride notifications use a neutral ride icon, not a car (TG-84): most rides
// are a triciclo or a moto, and a status notification's data carries no
// vehicle type (notify_ride_status_change writes type, ride_id and status
// only). When the data names the service (an offer: notify_driver_new_offer,
// 00356), rideVehicleIcon draws that vehicle instead, from the payload alone.
function buildIconMap(isDark: boolean): Record<string, { name: keyof typeof Ionicons.glyphMap; color: string }> {
  return {
    ride: { name: 'map', color: colors.brand.orange },
    ride_offer: { name: 'map', color: colors.brand.orange },
    ride_matching: { name: 'search', color: colors.brand.orange },
    proximity: { name: 'navigate', color: isDark ? '#60A5FA' : '#2563eb' },
    chat: { name: 'chatbubble', color: isDark ? '#60A5FA' : '#2563eb' },
    payment: { name: 'card', color: isDark ? '#4ADE80' : '#16a34a' },
    wallet_recharge: { name: 'arrow-down-circle', color: isDark ? '#4ADE80' : '#16a34a' },
    wallet_recharge_refund: { name: 'arrow-undo', color: colors.brand.orange },
    wallet_credit: { name: 'arrow-down-circle', color: isDark ? '#4ADE80' : '#16a34a' },
    wallet_debit: { name: 'arrow-up-circle', color: isDark ? '#F87171' : '#dc2626' },
    lost_item: { name: 'search', color: colors.brand.orange },
    dispute_update: { name: 'alert-circle', color: isDark ? '#FB923C' : '#ea580c' },
    scheduled_ride: { name: 'calendar', color: isDark ? '#60A5FA' : '#2563eb' },
    sos: { name: 'warning', color: isDark ? '#F87171' : '#dc2626' },
    delivery: { name: 'cube', color: colors.brand.orange },
    announcement: { name: 'megaphone', color: isDark ? '#A78BFA' : '#7c3aed' },
    blog: { name: 'newspaper', color: isDark ? '#60A5FA' : '#2563eb' },
    news: { name: 'newspaper', color: isDark ? '#60A5FA' : '#2563eb' },
    promo: { name: 'gift', color: isDark ? '#A78BFA' : '#7c3aed' },
    campaign: { name: 'megaphone', color: isDark ? '#A78BFA' : '#7c3aed' },
    system: { name: 'information-circle', color: isDark ? '#9CA3AF' : '#6b7280' },
  };
}

type RowIcon =
  | { family: 'ionicons'; name: keyof typeof Ionicons.glyphMap; color: string }
  | { family: 'mci'; name: keyof typeof MaterialCommunityIcons.glyphMap; color: string };

/** Categories whose icon can name the vehicle, when their data says which one. */
const VEHICLE_ICON_CATEGORIES = new Set(['ride', 'ride_offer']);

/**
 * The vehicle a notification's own data names, or null to keep the neutral
 * icon. Reads only `data.service_type`: no request per row. `mensajeria`
 * goes to every vehicle type, so it names none.
 */
function rideVehicleIcon(item: AppNotification): RowIcon | null {
  if (!VEHICLE_ICON_CATEGORIES.has(item.type)) return null;
  const service = item.data?.service_type;
  if (typeof service !== 'string') return null;
  const color = colors.brand.orange;
  if (service.startsWith('triciclo_')) return { family: 'mci', name: 'rickshaw', color };
  if (service.startsWith('moto_')) return { family: 'mci', name: 'motorbike', color };
  if (service === 'auto_standard' || service === 'auto_confort') return { family: 'ionicons', name: 'car', color };
  return null;
}

// Defensive fallback for any category not in the map above (tsconfig has
// noUncheckedIndexedAccess, so the lookup is T | undefined).
const FALLBACK_ICON: { name: keyof typeof Ionicons.glyphMap; color: string } = {
  name: 'information-circle',
  color: '#6b7280',
};

/** The side margin of the page and the space above its header (TG-104, D26). The rows run edge to edge; what they say does not. */
const GUTTER = spacing[5];
const HEADER_TOP = 14;
const MIN_TOUCH = 44;

function timeAgo(dateStr: string): string {
  return formatTimestamp(dateStr, 'relative');
}

/** The list and its number on Home are shared by the whole app: an answer for an account that left must not reach them. */
const isSignedIn = (userId: string) => useAuthStore.getState().user?.id === userId;

export default function NotificationsScreen() {
  const insets = useSafeAreaInsets();
  const { t } = useTranslation('rider');
  const colorScheme = useColorScheme();
  const isDark = colorScheme === 'dark';
  const ICON_MAP = useMemo(() => buildIconMap(isDark), [isDark]);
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
        // The server leaves what is read out of «No leídas»: the page starts after the ones still in it.
        const shown = useNotificationStore.getState().notifications;
        const offset = filter === 'unread' ? shown.filter((n) => !n.read).length : shown.length;
        return notificationService.getInboxNotifications(userId, {
          unreadOnly: filter === 'unread',
          limit: 20,
          offset: reset ? 0 : offset,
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
    const icon: RowIcon = rideVehicleIcon(item)
      ?? { family: 'ionicons', ...(ICON_MAP[item.type] ?? FALLBACK_ICON) };
    return (
      <Pressable
        onPress={() => handleTap(item)}
        className={`flex-row py-3 border-b border-neutral-100 dark:border-neutral-800 ${!item.read ? 'bg-orange-50/50 dark:bg-orange-950/30' : ''}`}
        style={{ paddingHorizontal: GUTTER }}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}: ${item.body}`}
        // The orange dot, for whoever does not see it. Empty and not undefined: without the
        // text, Android keeps saying «No leída» on a row that was read.
        aria-valuetext={item.read ? '' : t('notifications.unread_one')}
      >
        <View className="w-10 h-10 rounded-full items-center justify-center mr-3" style={{ backgroundColor: icon.color ? `${icon.color}20` : 'transparent' }}>
          {icon.family === 'mci'
            ? <MaterialCommunityIcons name={icon.name} size={20} color={icon.color} />
            : <Ionicons name={icon.name} size={20} color={icon.color} />}
        </View>
        <View className="flex-1 mr-2">
          <Text variant="bodySmall" className={`font-semibold ${!item.read ? 'text-neutral-900 dark:text-neutral-100' : 'text-neutral-600 dark:text-neutral-400'}`}>
            {item.title}
          </Text>
          <Text variant="caption" color="secondary" numberOfLines={2}>
            {item.body}
          </Text>
        </View>
        <View className="items-end">
          <Text variant="caption" color="tertiary">{timeAgo(item.created_at)}</Text>
          {!item.read && (
            <View className="w-2 h-2 rounded-full bg-primary-500 mt-1" />
          )}
        </View>
      </Pressable>
    );
  };

  return (
    <Screen bg="cuban" padded={false} edges={SCREEN_EDGES_NO_BOTTOM}>
      <View style={{ paddingHorizontal: GUTTER, paddingTop: HEADER_TOP }}>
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
          paddingHorizontal: GUTTER,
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
                  filter === f ? 'bg-primary-500' : 'bg-neutral-100 dark:bg-neutral-800'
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
            style={{ minHeight: MIN_TOUCH, justifyContent: 'center', opacity: marking ? 0.5 : 1 }}
          >
            <Text variant="caption" color="primary" className="font-semibold">
              {t('notifications.mark_all_read')}
            </Text>
          </Pressable>
        )}
      </View>

      {isLoading && filtered.length === 0 ? (
        <View className="pt-2" style={{ paddingHorizontal: GUTTER }}>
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
              style={{ marginHorizontal: GUTTER }}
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
