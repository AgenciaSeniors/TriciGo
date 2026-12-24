/**
 * The floating header over the driver's map (home and trip): the logo, the bell and the status.
 *
 * TG-110 point 3: it had four pills (logo, language, bell, status) in three heights and four
 * backgrounds, with gaps of 2, 14 and 15 pt; "conductor" was squeezed against a divider, and
 * online the label shrank to "C…" and pushed the header down. Now every pill is
 * HOME_HEADER_ITEM_H tall on the same background, 8 pt apart, and the label is one line next to
 * the logo. The language lives in Settings (Perfil → Configuración).
 */
import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, View, Image, StyleSheet, Platform, Text as RNText, useWindowDimensions } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Ionicons } from '@expo/vector-icons';
import { midnightEmber } from '@tricigo/theme';
import { NotificationBell } from '@/components/NotificationBell';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/** The height of every pill of the header (the bell is a 44 pt circle). */
export const HOME_HEADER_ITEM_H = 44;
const GAP = 8;
const PILL_BG = 'rgba(14,14,26,0.9)';
const PILL_BORDER = 'rgba(255,255,255,0.06)';

/**
 * TG-110 round 1, R1: what the header shows on a narrow phone. With the bell, the fixed parts
 * (the screen margins, the logo pill with its wordmark, the bell, the gaps and the status pill's
 * dot and padding) take 252 pt; "Conductor" (12 pt) and the status (13 pt) share the rest. When
 * both do not fit, "Conductor" goes first; then the pills get compact (a smaller wordmark,
 * 10 pt padding: 32 pt less); then the status is said in its short form, if it has one
 * (`short`; since TG-113 the one long state, no signal, is an icon: NO_SIGNAL_ICON). Text
 * widths are estimated from Inter semibold (Codex measured at most 7 pt a letter at 12-13 pt).
 * A width of 0 (not known yet) keeps the full header.
 */
const FIXED_WITH_BELL = 252;
const COMPACT_SAVING = 32;
const BELL_AND_GAP = HOME_HEADER_ITEM_H + GAP;
const PT_PER_CHAR = 7;
const textWidth = (text: string) => Math.ceil(text.length * PT_PER_CHAR);
/**
 * TG-113: online without signal the status pill is an icon (20 pt) in place of the dot (10 pt) and
 * the words, which ran off a 360 dp screen; the words stay for a screen reader, and the sheet's
 * status pill says them. For the fit below it counts as 10 pt of "text".
 */
const NO_SIGNAL_ICON = 20;
export const NO_SIGNAL_STATUS = '';

export function homeHeaderFits({ width, bell, label, status, compact = false }: {
  width: number; bell: boolean; label: string | null; status: string; compact?: boolean;
}): boolean {
  const fixed = FIXED_WITH_BELL - (bell ? 0 : BELL_AND_GAP) - (compact ? COMPACT_SAVING : 0);
  const labelW = label ? GAP + textWidth(label) : 0;
  const statusW = status === NO_SIGNAL_STATUS ? NO_SIGNAL_ICON - 10 : textWidth(status);
  return fixed + labelW + statusW <= width;
}

export interface HomeHeaderLayout { showLabel: boolean; compact: boolean; status: string }

export function homeHeaderLayout({ width, bell, label, status, short }: {
  width: number; bell: boolean; label: string; status: string; short: string;
}): HomeHeaderLayout {
  if (width <= 0 || homeHeaderFits({ width, bell, label, status })) return { showLabel: true, compact: false, status };
  if (homeHeaderFits({ width, bell, label: null, status })) return { showLabel: false, compact: false, status };
  if (homeHeaderFits({ width, bell, label: null, status, compact: true })) return { showLabel: false, compact: true, status };
  return { showLabel: false, compact: true, status: short.length < status.length ? short : status };
}

export interface HomeHeaderProps {
  isOnline: boolean;
  /** The notification centre is on (feature flag). */
  notifEnabled: boolean;
}

export function HomeHeader({ isOnline, notifEnabled }: HomeHeaderProps) {
  const { t } = useTranslation('driver');
  // TG-113: online without signal the pill is an icon, with "Sin conexión · reintentando" for a
  // screen reader (NO_SIGNAL_ICON).
  const reachable = useOnlineStatus();
  const live = isOnline && reachable;
  const noSignal = isOnline && !reachable;
  // TG-406: a screen reader is told when the state changes, not when the header appears. Android
  // reads the live region of the pill (a new one for each state, by its key); iOS has none.
  const connectionState = noSignal ? 'reconnecting' : isOnline ? 'online' : 'offline';
  const connectionLabel = noSignal ? t('home.reconnecting') : isOnline ? t('home.online') : t('home.offline');
  const previousConnectionState = useRef(connectionState);
  useEffect(() => {
    if (Platform.OS === 'ios' && previousConnectionState.current !== connectionState) {
      AccessibilityInfo.announceForAccessibility(connectionLabel);
    }
    previousConnectionState.current = connectionState;
  }, [connectionState, connectionLabel]);
  const { width } = useWindowDimensions();
  const fullStatus = noSignal ? NO_SIGNAL_STATUS : connectionLabel;
  const layout = homeHeaderLayout({
    width,
    bell: notifEnabled,
    label: t('common.driver_label', { defaultValue: 'Conductor' }),
    status: fullStatus,
    short: fullStatus,
  });
  return (
    <View style={styles.row} pointerEvents="box-none">
      <View
        testID="home-header-logo"
        {...({ dataSet: { compact: String(layout.compact) } } as object)}
        style={[styles.pill, styles.logo, layout.compact && styles.compactPill, Platform.OS === 'web' && ({ backdropFilter: 'blur(12px)' } as object)]}
      >
        <Image
          source={require('../../assets/logo-wordmark-white.png')}
          style={[styles.wordmark, layout.compact && styles.compactWordmark]}
          resizeMode="contain"
        />
        {layout.showLabel && (
          <RNText numberOfLines={1} style={styles.label}>
            {t('common.driver_label', { defaultValue: 'Conductor' })}
          </RNText>
        )}
      </View>

      <View testID="header-actions" style={styles.actions}>
        {notifEnabled && (
          // The bell is already a 44 pt circle on the same background (NotificationBell).
          <NotificationBell testID="home-header-bell" />
        )}
        {noSignal ? (
          <View key={connectionState} testID="home-header-status" accessible accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityLabel={connectionLabel}
            style={[styles.pill, styles.status, layout.compact && styles.compactPill]}>
            <Ionicons name="cloud-offline-outline" size={NO_SIGNAL_ICON} color={midnightEmber.state.warning} />
          </View>
        ) : (
          <View key={connectionState} testID="home-header-status" accessible accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityLabel={connectionLabel}
            style={[styles.pill, styles.status, layout.compact && styles.compactPill]}>
            <View style={[styles.dot, { backgroundColor: live ? '#22c55e' : '#737373' }]} />
            <RNText numberOfLines={1} style={[styles.statusText, { color: live ? '#4ade80' : '#C9CDD4' }]}>
              {layout.status}
            </RNText>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: GAP,
    marginBottom: 8,
  },
  pill: {
    height: HOME_HEADER_ITEM_H,
    borderRadius: HOME_HEADER_ITEM_H / 2,
    backgroundColor: PILL_BG,
    borderWidth: 1,
    borderColor: PILL_BORDER,
    flexDirection: 'row',
    alignItems: 'center',
  },
  logo: {
    flexShrink: 1,
    minWidth: 0,
    paddingHorizontal: 14,
  },
  wordmark: {
    width: 76,
    height: 24,
    flexShrink: 0,
  },
  label: {
    flexShrink: 1,
    marginLeft: GAP,
    fontSize: 12,
    fontWeight: '600',
    fontFamily: 'Inter',
    color: '#C9CDD4',
  },
  actions: {
    flexDirection: 'row',
    flexShrink: 0,
    alignItems: 'center',
    gap: GAP,
  },
  status: {
    paddingHorizontal: 14,
    gap: 6,
  },
  // R1: 16 pt less of wordmark and 8 pt less of padding in each of the two pills.
  compactPill: {
    paddingHorizontal: 10,
  },
  compactWordmark: {
    width: 60,
    height: 19,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  statusText: {
    fontSize: 13,
    fontWeight: '600',
    fontFamily: 'Inter',
  },
});
