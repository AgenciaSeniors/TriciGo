import { View, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { PlainText as Text } from '@tricigo/ui/PlainText';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from '@tricigo/i18n';
import { useNotificationStore } from '@/stores/notification.store';

/**
 * The count grows with the person's text size up to here, like the rest of the header: more would
 * hide the bell. Its box grows with it, or the number was cut ("70" with the largest text of an iPhone).
 */
const MAX_SCALE = 1.3;
const BADGE = 16;

/** The bell and inbox read the same account unread total. */
export function NotificationBell({ testID }: { testID?: string } = {}) {
  const { t } = useTranslation('driver');
  const unreadCount = useNotificationStore((s) => s.unreadCount);
  const height = Math.round(BADGE * Math.min(Math.max(useWindowDimensions().fontScale, 1), MAX_SCALE));
  // What it grows goes up and to the side, not over the bell.
  const grown = height - BADGE;
  return (
    <Pressable
      testID={testID}
      style={styles.headerActionBtn}
      onPress={() => router.push('/notifications')}
      accessibilityRole="button"
      accessibilityLabel={unreadCount > 0 ? `${t('notifications.title')}, ${unreadCount}` : t('notifications.title')}
    >
      <Ionicons
        name={unreadCount > 0 ? 'notifications' : 'notifications-outline'}
        size={20}
        color="#fff"
      />
      {unreadCount > 0 && (
        <View
          testID="bell-unread"
          style={[styles.notifBadge, { top: -2 - grown, right: -2 - Math.min(grown, 2), minWidth: height, height, borderRadius: height / 2 }]}
        >
          <Text numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE} style={styles.notifBadgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  headerActionBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(10,14,26,0.94)',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  notifBadge: {
    position: 'absolute',
    backgroundColor: '#ef4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  notifBadgeText: {
    color: '#fff',
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '700',
  },
});
