import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';

const STEP_KEYS: Record<string, string> = {
  accepted: 'trip.step_accepted',
  driver_en_route: 'trip.step_en_route',
  arrived_at_pickup: 'trip.step_arrived',
  in_progress: 'trip.step_in_progress',
  arrived_at_destination: 'trip.step_at_destination',
};

interface TripMapLoadingProps {
  status: string;
  ready?: boolean;
  topInset: number;
  bottomInset: number;
  offline?: boolean;
  unavailable?: boolean;
  onRetry?: () => void;
}

/** The confirmed step stays visible above the trip sheet until the map has rendered. */
export function TripMapLoading({ status, ready = false, topInset, bottomInset, offline, unavailable, onRetry }: TripMapLoadingProps) {
  const { t } = useTranslation('driver');
  if (ready) return null;
  return (
    <View
      testID="trip-map-loading"
      pointerEvents="box-none"
      style={[StyleSheet.absoluteFillObject, { backgroundColor: midnightEmber.map.bg.surface }]}
    >
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', top: topInset, bottom: bottomInset, left: 24, right: 24, alignItems: 'center', justifyContent: 'center', gap: 8 }}
      >
        <Text variant="h4" style={{ color: midnightEmber.map.text.primary }} accessibilityLiveRegion="polite">
          {t(STEP_KEYS[status] ?? 'trip.in_progress')}
        </Text>
        {!offline && !unavailable && <ActivityIndicator testID="trip-map-spinner" size="large" color={midnightEmber.accent[500]} />}
        <Text variant="bodySmall" style={{ color: midnightEmber.map.text.secondary, textAlign: 'center' }}>
          {offline
            ? t('network.offline', { ns: 'common' })
            : unavailable ? t('common.map_unavailable') : t('map.preparing')}
        </Text>
        {onRetry && (offline || unavailable) ? (
          <Pressable onPress={onRetry} accessibilityRole="button" style={{ padding: 12, minHeight: 44 }}>
            <Text style={{ color: midnightEmber.accent[500] }}>{t('common.retry')}</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
