/**
 * What the map says while its style is still loading (TG-108).
 *
 * Accepting a trip swaps the idle map for the trip map, a new MapView that loads its style again.
 * On a slow line that took about 28 s of an almost blank grey grid with a giant "LA HABANA" cut at
 * the edges, no "Aceptado" and no sign that anything was loading. This chip sits over the grid:
 * a spinner, and on a trip the step ("Viaje aceptado") so the driver knows the accept went through.
 */
import React from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { useTranslation } from '@tricigo/i18n';
import { midnightEmber } from '@tricigo/theme';

interface MapLoadingOverlayProps {
  /** The trip's status, or null/undefined on the idle map. */
  rideStatus?: string | null;
}

export function mapLoadingLabel(rideStatus: string | null | undefined): { key: string; defaultValue: string } {
  if (rideStatus === 'accepted') {
    return { key: 'map.loading_accepted', defaultValue: 'Viaje aceptado · cargando el mapa' };
  }
  return { key: 'map.loading', defaultValue: 'Cargando el mapa…' };
}

export function MapLoadingOverlay({ rideStatus }: MapLoadingOverlayProps) {
  const { t } = useTranslation('driver');
  const label = mapLoadingLabel(rideStatus);
  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        accessibilityRole="progressbar"
        accessibilityLabel={t(label.key, { defaultValue: label.defaultValue })}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          paddingVertical: 10,
          paddingHorizontal: 16,
          borderRadius: midnightEmber.radius.card,
          backgroundColor: midnightEmber.map.bg.elevated,
          borderWidth: 1,
          borderColor: midnightEmber.map.line.hairline,
        }}
      >
        <ActivityIndicator size="small" color={midnightEmber.accent[500]} />
        <Text variant="body" style={{ color: midnightEmber.map.text.primary, fontWeight: '600' }}>
          {t(label.key, { defaultValue: label.defaultValue })}
        </Text>
      </View>
    </View>
  );
}
