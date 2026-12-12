import React, { useEffect, useState, useCallback } from 'react';
import { View, Pressable, Animated } from 'react-native';
import { Text } from '@tricigo/ui';
import {
  getOnlineStatus,
  onQueueChange,
  type QueuedMutation,
  type ProcessingStatus,
} from '@tricigo/api';
import { getOfflineActionIcon, getOfflineActionKey, timeAgoUnits } from '@tricigo/utils/offlineLabels';
import { darkColors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';

/**
 * Enhanced offline banner with expandable pending actions queue.
 * Shows sync progress and individual mutation status.
 */
export function OfflineBanner() {
  const { t } = useTranslation('common');

  // The queued action and how long ago it was queued, in the app's language:
  // the helpers give a key and numbers (they used to return Spanish).
  const actionLabel = (action: string) => {
    const entry = getOfflineActionKey(action);
    return entry ? t(entry.key, { defaultValue: entry.defaultLabel }) : action;
  };
  const queuedAgo = (timestampMs: number) => {
    const ago = timeAgoUnits(timestampMs);
    if (ago.unit === 'now') return t('offline_banner.queued_now', { defaultValue: 'ahora' });
    return ago.unit === 'minutes'
      ? t('offline_banner.queued_minutes_ago', { defaultValue: 'hace {{count}} min', count: ago.count })
      : t('offline_banner.queued_hours_ago', { defaultValue: 'hace {{count}} h', count: ago.count });
  };
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const isDark = resolvedScheme === 'dark';
  const [isOnline, setIsOnline] = useState(true);
  const [mutations, setMutations] = useState<QueuedMutation[]>([]);
  const [processing, setProcessing] = useState<ProcessingStatus>({
    isProcessing: false,
    currentAction: null,
    currentIndex: 0,
    total: 0,
  });
  const [expanded, setExpanded] = useState(false);
  // TG-91: drawn at the very top, the banner covered the phone's clock.
  const insets = useSafeAreaInsets();

  useEffect(() => {
    // Poll online status (NetInfo is set externally)
    const interval = setInterval(() => {
      setIsOnline(getOnlineStatus());
    }, 2000);

    // Subscribe to queue changes
    const unsubscribe = onQueueChange((queue, status) => {
      setMutations(queue);
      setProcessing(status);
    });

    return () => {
      clearInterval(interval);
      unsubscribe();
    };
  }, []);

  const pending = mutations.length;

  if (isOnline && pending === 0) return null;

  const progressPct = processing.isProcessing && processing.total > 0
    ? Math.round((processing.currentIndex / processing.total) * 100)
    : 0;

  return (
    <View className="bg-yellow-500 dark:bg-yellow-900/80" style={{ paddingTop: insets.top }} accessibilityLiveRegion="polite">
      {/* Header */}
      <Pressable
        onPress={() => pending > 0 && setExpanded(!expanded)}
        className="px-4 py-2 flex-row items-center justify-between"
        accessibilityRole="button"
        accessibilityState={{ expanded }}
      >
        <View className="flex-row items-center gap-2 flex-1">
          <Ionicons
            name={!isOnline ? 'cloud-offline-outline' : 'sync-outline'}
            size={14}
            color={isDark ? '#fbbf24' : '#1a1a1a'}
          />
          <Text variant="caption" className="font-semibold text-neutral-900 dark:text-yellow-100 flex-1" numberOfLines={1}>
            {processing.isProcessing && processing.currentAction
              ? t('offline_banner.syncing_action', {
                  defaultValue: 'Sincronizando {{current}}/{{total}}: {{action}}...',
                  current: processing.currentIndex,
                  total: processing.total,
                  action: actionLabel(processing.currentAction),
                })
              : !isOnline
                ? pending > 0
                  ? t('offline_banner.offline_pending', {
                      defaultValue: 'Sin conexión · {{count}} pendientes',
                      count: pending,
                    })
                  : t('network.offline', { defaultValue: 'Sin conexión' })
                : t('offline_banner.syncing_changes', {
                    defaultValue: 'Sincronizando {{count}} cambios...',
                    count: pending,
                  })}
          </Text>
        </View>
        {pending > 0 && (
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={14}
            color={isDark ? '#fbbf24' : '#1a1a1a'}
          />
        )}
      </Pressable>

      {/* Progress bar */}
      {processing.isProcessing && (
        <View className="h-0.5 bg-yellow-600">
          <View
            className="h-full bg-green-600"
            style={{ width: `${progressPct}%` }}
            accessibilityRole="progressbar"
            accessibilityValue={{ min: 0, max: 100, now: progressPct }}
          />
        </View>
      )}

      {/* Expanded queue */}
      {expanded && mutations.length > 0 && (
        <View className="px-4 pb-2">
          {mutations.map((m) => (
            <View key={m.id} className="flex-row items-center py-1.5 gap-2">
              <Ionicons
                name={getOfflineActionIcon(m.action) as any}
                size={14}
                color={isDark ? '#d4d4d4' : '#44403c'}
              />
              <Text variant="caption" className="text-neutral-800 dark:text-neutral-200 flex-1">
                {actionLabel(m.action)}
              </Text>
              <Text variant="caption" className="text-neutral-600 dark:text-neutral-400 opacity-70">
                {queuedAgo(m.timestamp)}
              </Text>
              {m.retries > 0 && (
                <Text variant="caption" className="text-red-800 dark:text-red-300 font-medium">
                  {m.retries}/3
                </Text>
              )}
            </View>
          ))}
        </View>
      )}
    </View>
  );
}
