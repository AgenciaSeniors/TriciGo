/**
 * The floating header over the driver's map (home and trip): the logo, the bell and the status.
 *
 * TG-110 point 3: it had four pills (logo, language, bell, status) in three heights and four
 * backgrounds, with gaps of 2, 14 and 15 pt; "conductor" was squeezed against a divider, and
 * online the label shrank to "C…" and pushed the header down. Now every pill is
 * HOME_HEADER_ITEM_H tall on the same background, 8 pt apart, and the label is one line next to
 * the logo. The language lives in Settings (Perfil → Configuración).
 */
import React from 'react';
import { View, Image, StyleSheet, Platform, Text as RNText } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { NotificationBell } from '@/components/NotificationBell';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';

/** The height of every pill of the header (the bell is a 44 pt circle). */
export const HOME_HEADER_ITEM_H = 44;
const GAP = 8;
const PILL_BG = 'rgba(14,14,26,0.9)';
const PILL_BORDER = 'rgba(255,255,255,0.06)';

export interface HomeHeaderProps {
  isOnline: boolean;
  /** The notification centre is on (feature flag). */
  notifEnabled: boolean;
}

export function HomeHeader({ isOnline, notifEnabled }: HomeHeaderProps) {
  const { t } = useTranslation('driver');
  // TG-113: online without signal reads "Sin conexión · reintentando" with a grey dot.
  const reachable = useOnlineStatus();
  const live = isOnline && reachable;
  return (
    <View style={styles.row} pointerEvents="box-none">
      <View
        testID="home-header-logo"
        style={[styles.pill, styles.logo, Platform.OS === 'web' && ({ backdropFilter: 'blur(12px)' } as object)]}
      >
        <Image
          source={require('../../assets/logo-wordmark-white.png')}
          style={styles.wordmark}
          resizeMode="contain"
        />
        <RNText numberOfLines={1} style={styles.label}>
          {t('common.driver_label', { defaultValue: 'Conductor' })}
        </RNText>
      </View>

      <View testID="header-actions" style={styles.actions}>
        {notifEnabled && (
          // The bell is already a 44 pt circle on the same background (NotificationBell).
          <NotificationBell testID="home-header-bell" />
        )}
        <View testID="home-header-status" style={[styles.pill, styles.status]}>
          <View style={[styles.dot, { backgroundColor: live ? '#22c55e' : '#737373' }]} />
          <RNText numberOfLines={1} style={[styles.statusText, { color: live ? '#4ade80' : '#C9CDD4' }]}>
            {isOnline ? (reachable ? t('home.online') : t('home.reconnecting')) : t('home.offline')}
          </RNText>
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
