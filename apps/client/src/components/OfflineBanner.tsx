import React, { useEffect, useState } from 'react';
import { View, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { Text } from '@tricigo/ui';
import { UnsentNotice } from '@tricigo/ui/UnsentNotice';
import {
  getPendingMutations,
  getProcessingStatus,
  onQueueChange,
  type QueuedMutation,
  type ProcessingStatus,
} from '@tricigo/api';
import { getOfflineActionIcon, getOfflineActionKey, timeAgoUnits } from '@tricigo/utils/offlineLabels';
import { useTokens } from '@/hooks/useTokens';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '@tricigo/i18n';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { NOTICE_COLORS, NOTICE_EDGE, NOTICE_ICON } from './ConnectionNotice';

/** The times the queue sends an action that the server rejects (MAX_RETRIES of offlineQueue). */
const MAX_ATTEMPTS = 3;
/** The side margin of the screens below, so the icon lines up with them. */
const GUTTER = 20;
/** How often an open list refreshes "hace 5 min". */
const AGE_TICK_MS = 30_000;

/**
 * The notice at the top of the app: what is happening (no connection, sending,
 * waiting to try again), how much is pending and, when it is tapped, what.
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
  const tokens = useTokens();
  const { height: windowHeight } = useWindowDimensions();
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

  // The list can stay open for as long as the connection is down.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!expanded) return undefined;
    const timer = setInterval(() => tick((n) => n + 1), AGE_TICK_MS);
    return () => clearInterval(timer);
  }, [expanded]);

  const pending = mutations.length;

  if (isOnline && pending === 0) return <UnsentNotice topInset={insets.top} insetColor={tokens.bg.paper} />;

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

  // Connected with nothing being sent: the server rejected an action and the
  // queue waits before it tries again. "Sincronizando" is only for sending.
  const message = !isOnline
    ? pending > 0
      ? t('offline_banner.reconnecting_pending', { count: pending })
      : t('offline_banner.reconnecting')
    : !processing.isProcessing
    ? t('offline_banner.waiting', { count: pending })
    : processing.currentAction
    ? t('offline_banner.syncing_action', {
        defaultValue: 'Sincronizando {{current}}/{{total}}: {{action}}...',
        current: processing.currentIndex,
        total: processing.total,
        action: actionLabel(processing.currentAction),
      })
    : t('offline_banner.syncing_changes', {
        defaultValue: 'Sincronizando {{count}} cambios...',
        count: pending,
      });
  const icon = !isOnline ? 'cloud-offline-outline' : processing.isProcessing ? 'sync-outline' : 'time-outline';

  const notice = (
    <View style={{ backgroundColor: NOTICE_COLORS.surface, borderLeftWidth: NOTICE_EDGE, borderLeftColor: NOTICE_COLORS.accent }}>
      {/* Header */}
      <Header
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          minHeight: pending > 0 ? 44 : undefined,
          paddingLeft: GUTTER - NOTICE_EDGE,
          paddingRight: GUTTER,
          paddingVertical: 8,
        }}
        {...disclosure}
      >
        <Ionicons name={icon} size={NOTICE_ICON} color={NOTICE_COLORS.accent} />
        <Text variant="bodySmall" style={{ color: NOTICE_COLORS.title, flex: 1, marginLeft: 8, fontWeight: '600' }}>
          {message}
        </Text>
        {pending > 0 && (
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={NOTICE_ICON}
            color={NOTICE_COLORS.accent}
            style={{ marginLeft: 8 }}
          />
        )}
      </Header>

      {/* Progress bar */}
      {processing.isProcessing && (
        <View style={{ height: 2, backgroundColor: NOTICE_COLORS.track }}>
          <View
            style={{ height: '100%', width: `${progressPct}%`, backgroundColor: NOTICE_COLORS.accent }}
            accessibilityRole="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progressPct}
          />
        </View>
      )}

      {/* What is pending. A long list scrolls inside the notice: the screen stays in reach. */}
      {expanded && pending > 0 && (
        <ScrollView
          testID="offline-queue"
          style={{ maxHeight: Math.round(windowHeight * 0.4), flexGrow: 0 }}
          contentContainerStyle={{ paddingLeft: GUTTER - NOTICE_EDGE, paddingRight: GUTTER, paddingBottom: 8 }}
        >
          {mutations.map((m) => (
            <View key={m.id} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 6 }}>
              <Ionicons
                name={getOfflineActionIcon(m.action) as keyof typeof Ionicons.glyphMap}
                size={NOTICE_ICON}
                color={NOTICE_COLORS.detail}
              />
              <View style={{ flex: 1, marginLeft: 8 }}>
                <Text variant="bodySmall" style={{ color: NOTICE_COLORS.title }}>
                  {actionLabel(m.action)}
                </Text>
                <Text variant="caption" style={{ color: NOTICE_COLORS.detail }}>
                  {m.retries > 0
                    ? `${queuedAgo(m.timestamp)} · ${t('offline_banner.attempts', { current: m.retries, total: MAX_ATTEMPTS })}`
                    : queuedAgo(m.timestamp)}
                </Text>
              </View>
            </View>
          ))}
        </ScrollView>
      )}
      <UnsentNotice />
    </View>
  );

  return (
    <View style={{ paddingTop: insets.top, backgroundColor: tokens.bg.paper }} accessibilityLiveRegion="polite">
      {notice}
    </View>
  );
}
