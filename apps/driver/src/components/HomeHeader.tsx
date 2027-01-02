/**
 * The floating header over the driver's map (home and trip): the logo, the language, the bell and
 * the status.
 *
 * TG-110 point 3: its pills had three heights and four backgrounds, with gaps of 2, 14 and 15 pt,
 * and "Conductor" was squeezed against a divider. Now every pill is HOME_HEADER_ITEM_H tall on the
 * same background, with the same gap. TG-8: the role goes under the wordmark and the language is a
 * round button like the bell, so the four fit on a phone of 320. The state is the only part that
 * gives way: with large text "En línea" goes in two lines. TG-389: off shift it is only the grey dot;
 * the screen reader still says the words, and the sheet below shows them.
 */
import React, { useEffect, useRef } from 'react';
import { AccessibilityInfo, View, Image, StyleSheet, Platform, useWindowDimensions } from 'react-native';
import { PlainText as RNText } from '@tricigo/ui/PlainText';
import { useTranslation } from '@tricigo/i18n';
import { Ionicons } from '@expo/vector-icons';
import { midnightEmber } from '@tricigo/theme';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';
import { NotificationBell } from '@/components/NotificationBell';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/** The height of every pill of the header (the language and the bell are 44 pt circles). */
export const HOME_HEADER_ITEM_H = 44;
// Almost solid, for the light map under it. The language and the bell have the same one.
const PILL_BG = 'rgba(10,14,26,0.94)';
const PILL_BORDER = 'rgba(255,255,255,0.06)';
const WORDMARK_W = 76;
/**
 * TG-113: online without signal the status pill is an icon in place of the dot and the words,
 * which ran off a 360 dp screen; the words stay for a screen reader, and the sheet says them.
 */
const NO_SIGNAL_ICON = 20;
/** Text grows with the phone's setting up to here: more does not fit in a pill of 44. */
const MAX_TEXT_SCALE = 1.3;

/** The spaces of the header, and the tighter ones for a phone where those do not fit (320). */
const SPACES = {
  full: { gap: 8, logoPad: 14, statusPad: 14, dotGap: 6 },
  compact: { gap: 5, logoPad: 10, statusPad: 8, dotGap: 5 },
} as const;
/** Beside the words, and alone in the circle off shift (TG-389). */
const DOT = { online: 8, offline: 10 } as const;

/** What the home leaves at each side of the header ((tabs)/index.tsx, floatingHeaderContainer). */
const SCREEN_MARGIN = 16;
const BORDERS = 2;
/** Inter semibold at 13 pt takes at most this for a letter. */
const PT_PER_CHAR = 7;

/** The longest line of a state in the best two lines. */
function stateWidth(state: string): number {
  const words = state.split(' ');
  const splits = words.map((_, i) => Math.max(words.slice(0, i).join(' ').length, words.slice(i).join(' ').length));
  return Math.min(...splits) * PT_PER_CHAR;
}

/** Whether the logo, the language, the bell and a state go side by side. */
export function homeHeaderFits({ width, bell, state, compact, fontScale = 1 }: {
  width: number; bell: boolean; state: string; compact: boolean; fontScale?: number;
}): boolean {
  const s = SPACES[compact ? 'compact' : 'full'];
  const logo = WORDMARK_W + 2 * s.logoPad + BORDERS;
  const rounds = (bell ? 2 : 1) * (HOME_HEADER_ITEM_H + s.gap);
  const status = 2 * s.statusPad + BORDERS + DOT.online + s.dotGap + stateWidth(state) * Math.min(fontScale, MAX_TEXT_SCALE);
  return 2 * SCREEN_MARGIN + logo + s.gap + rounds + status <= width;
}

export interface HomeHeaderProps {
  isOnline: boolean;
  /** The notification centre is on (feature flag). */
  notifEnabled: boolean;
}

export function HomeHeader({ isOnline, notifEnabled }: HomeHeaderProps) {
  const { t } = useTranslation('driver');
  const reachable = useOnlineStatus();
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
  // The same spaces in every state: the header does not move when the driver goes online. A width
  // of 0 is not known yet.
  const { width, fontScale } = useWindowDimensions();
  const compact = width > 0 && !homeHeaderFits({ width, bell: notifEnabled, state: t('home.online'), compact: false, fontScale });
  const spaces = SPACES[compact ? 'compact' : 'full'];
  const dot = isOnline ? DOT.online : DOT.offline;
  return (
    <View style={[styles.row, { gap: spaces.gap }]} pointerEvents="box-none">
      <View
        testID="home-header-logo"
        {...({ dataSet: { compact: String(compact) } } as object)}
        style={[styles.pill, styles.logo, { paddingHorizontal: spaces.logoPad }, Platform.OS === 'web' && ({ backdropFilter: 'blur(12px)' } as object)]}
      >
        <Image source={require('../../assets/logo-wordmark-white.png')} style={styles.wordmark} resizeMode="contain" />
        <RNText numberOfLines={1} maxFontSizeMultiplier={MAX_TEXT_SCALE} style={styles.label}>
          {t('common.driver_label', { defaultValue: 'Conductor' })}
        </RNText>
      </View>

      <View testID="header-actions" style={[styles.actions, { gap: spaces.gap }]}>
        <LanguageSwitcher variant="round" />
        {notifEnabled && <NotificationBell testID="home-header-bell" />}
        <View key={connectionState} testID="home-header-status" accessible accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityLabel={connectionLabel}
          style={[styles.pill, styles.status, fontScale > MAX_TEXT_SCALE && styles.statusLargeText, { paddingHorizontal: spaces.statusPad, gap: spaces.dotGap }]}>
          {noSignal ? (
            <Ionicons name="cloud-offline-outline" size={NO_SIGNAL_ICON} color={midnightEmber.state.warning} />
          ) : (
            <>
              <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: isOnline ? '#22c55e' : '#737373' }} />
              {isOnline && (
                <RNText numberOfLines={2} maxFontSizeMultiplier={MAX_TEXT_SCALE} style={[styles.statusText, { color: '#4ade80' }]}>
                  {connectionLabel}
                </RNText>
              )}
            </>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pill: {
    height: HOME_HEADER_ITEM_H,
    borderRadius: HOME_HEADER_ITEM_H / 2,
    backgroundColor: PILL_BG,
    borderWidth: 1,
    borderColor: PILL_BORDER,
    justifyContent: 'center',
  },
  logo: {
    flexDirection: 'column',
    flexShrink: 0,
  },
  wordmark: {
    width: WORDMARK_W,
    height: 19,
  },
  label: {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: '600',
    fontFamily: 'Inter',
    color: '#C9CDD4',
  },
  actions: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
  },
  status: {
    flexDirection: 'row',
    flexShrink: 1,
    minWidth: HOME_HEADER_ITEM_H,
    alignItems: 'center',
  },
  // Two lines of large text are taller than the pill, whose fixed height cut the second one (TG-513).
  statusLargeText: { height: 'auto', minHeight: HOME_HEADER_ITEM_H },
  statusText: {
    flexShrink: 1,
    fontSize: 13,
    lineHeight: 16,
    fontWeight: '600',
    fontFamily: 'Inter',
  },
});
