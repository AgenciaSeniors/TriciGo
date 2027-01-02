import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import React, { useEffect, useRef, useState } from 'react';
import { View, Pressable, StatusBar } from 'react-native';
import { Text } from '@tricigo/ui';
import { holdStatusBarIcons } from '@tricigo/ui/statusBarIcons';
import { midnightEmber } from '@tricigo/theme';
import { UnsentNotice } from '@tricigo/ui/UnsentNotice';
import {
  onQueueChange,
  getPendingMutations,
  getProcessingStatus,
  type QueuedMutation,
  type ProcessingStatus,
} from '@tricigo/api';
import { getOfflineActionIcon, getOfflineActionKey, timeAgoUnits } from '@tricigo/utils/offlineLabels';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';

/**
 * Enhanced offline banner (dark theme variant) with expandable pending actions queue.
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
  const isOnline = useOnlineStatus();
  const insets = useSafeAreaInsets();
  const [mutations, setMutations] = useState<QueuedMutation[]>(getPendingMutations);
  const [processing, setProcessing] = useState<ProcessingStatus>(getProcessingStatus);
  const [expanded, setExpanded] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const wasOnline = useRef(isOnline);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!wasOnline.current && isOnline) {
      setIsReconnecting(true);
      timer = setTimeout(() => setIsReconnecting(false), 3000);
    } else if (!isOnline) setIsReconnecting(false);
    wasOnline.current = isOnline;
    return () => { clearTimeout(timer); };
  }, [isOnline]);

  useEffect(() => {
    const unsubscribe = onQueueChange((queue, status) => {
      setMutations(queue);
      setProcessing(status);
    });

    return () => {
      unsubscribe();
    };
  }, []);

  const pending = mutations.length;
  const visible = !isOnline || pending > 0 || isReconnecting;

  // The band behind the clock is this notice's navy, so the pages below ask for light icons too.
  useEffect(() => (visible ? holdStatusBarIcons('light-content') : undefined), [visible]);

  if (!visible) return <UnsentNotice topInset={insets.top} />;

  const progressPct = processing.isProcessing && processing.total > 0
    ? Math.round((processing.currentIndex / processing.total) * 100)
    : 0;

  const { bg, text } = midnightEmber.map;
  const accent = midnightEmber.accent[500];
  const notice = (
    <View style={{ backgroundColor: bg.surface }}>
      {/* Header */}
      <Pressable
        onPress={() => pending > 0 && setExpanded(!expanded)}
        className="px-4 py-2 flex-row items-center justify-between"
      >
        <View className="flex-row items-center gap-2 flex-1">
          <Ionicons
            name={!isOnline ? 'cloud-offline-outline' : isReconnecting ? 'reload-outline' : 'sync-outline'}
            size={14}
            color={accent}
          />
          <Text variant="caption" className="font-semibold flex-1" style={{ color: text.primary }} numberOfLines={1}>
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
                : isReconnecting
                  ? t('network.reconnecting', { defaultValue: 'Reconectando...' })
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
      </Pressable>

      {/* Progress bar */}
      {processing.isProcessing && (
        <View
          className="h-0.5"
          accessible
          accessibilityRole="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progressPct}
          style={{ backgroundColor: bg.elevated }}
        >
          <View className="h-full" style={{ width: `${progressPct}%`, backgroundColor: accent }} />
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
                color={text.secondary}
              />
              <Text variant="caption" className="flex-1" style={{ color: text.primary }}>
                {actionLabel(m.action)}
              </Text>
              <Text variant="caption" style={{ color: text.secondary }}>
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
      <UnsentNotice />
    </View>
  );

  // The strip behind the clock and the notice are one navy band (TG-103). A grey one reads with
  // neither ink on Android, whose dark icons are black at 60%.
  return (
    <View style={{ backgroundColor: bg.surface }}>
      <StatusBar barStyle="light-content" />
      <View style={{ height: insets.top, backgroundColor: bg.surface }} />
      {notice}
    </View>
  );
}
