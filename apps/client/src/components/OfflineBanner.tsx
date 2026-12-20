import React, { useEffect, useState } from 'react';
import { View, Pressable } from 'react-native';
import { Text } from '@tricigo/ui';
import {
  getPendingMutations,
  getProcessingStatus,
  onQueueChange,
  type QueuedMutation,
  type ProcessingStatus,
} from '@tricigo/api';
import { getOfflineActionIcon, getOfflineActionKey, timeAgoUnits } from '@tricigo/utils/offlineLabels';
import { colors } from '@tricigo/theme';
import { useThemeStore } from '@/stores/theme.store';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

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
  // Opaque fills keep the status legible over both the map and sheet.
  const backgroundColor = isDark ? colors.primary[950] : colors.primary[50];
  const accent = isDark ? colors.primary[300] : colors.primary[800];
  const detail = isDark ? colors.neutral[200] : colors.neutral[700];
  const isOnline = useOnlineStatus();
  const [mutations, setMutations] = useState<QueuedMutation[]>(getPendingMutations);
  const [processing, setProcessing] = useState<ProcessingStatus>(getProcessingStatus);
  const [expanded, setExpanded] = useState(false);
  // TG-91: drawn at the very top, the banner covered the phone's clock.
  const insets = useSafeAreaInsets();

  useEffect(() => {
    return onQueueChange((queue, status) => {
      if (queue.length === 0) setExpanded(false);
      setMutations(queue);
      setProcessing(status);
    });
  }, []);

  const pending = mutations.length;

  if (isOnline && pending === 0) return null;

  const Header = pending > 0 ? Pressable : View;
  const disclosure = pending > 0
    ? {
        accessibilityRole: 'button' as const,
        'aria-expanded': expanded,
        onPress: () => setExpanded((open) => !open),
      }
    : {};

  const progressPct = processing.isProcessing && processing.total > 0
    ? Math.round((processing.currentIndex / processing.total) * 100)
    : 0;

  return (
    <View style={{ paddingTop: insets.top, backgroundColor }} accessibilityLiveRegion="polite">
      {/* Header */}
      <Header className="px-4 py-2 flex-row items-center justify-between" {...disclosure}>
        <View className="flex-row items-center gap-2 flex-1">
          <Ionicons
            name={!isOnline ? 'cloud-offline-outline' : 'sync-outline'}
            size={14}
            color={accent}
          />
          <Text variant="caption" className="font-semibold flex-1" style={{ color: accent }} numberOfLines={1}>
            {!isOnline
              ? pending > 0
                ? t('offline_banner.reconnecting_pending', { count: pending })
                : t('offline_banner.reconnecting')
              : processing.isProcessing && processing.currentAction
              ? t('offline_banner.syncing_action', {
                  defaultValue: 'Sincronizando {{current}}/{{total}}: {{action}}...',
                  current: processing.currentIndex,
                  total: processing.total,
                  action: actionLabel(processing.currentAction),
                })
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
            color={accent}
          />
        )}
      </Header>

      {/* Progress bar */}
      {processing.isProcessing && (
        <View className="h-0.5" style={{ backgroundColor: isDark ? colors.brand.black : colors.brand.white }}>
          <View
            className="h-full"
            style={{ width: `${progressPct}%`, backgroundColor: colors.brand.orange }}
            accessibilityRole="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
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
                color={detail}
              />
              <Text variant="caption" className="flex-1" style={{ color: detail }}>
                {actionLabel(m.action)}
              </Text>
              <Text variant="caption" style={{ color: detail }}>
                {queuedAgo(m.timestamp)}
              </Text>
              {m.retries > 0 && (
                <Text variant="caption" className="font-medium" style={{ color: accent }}>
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
