// ============================================================
// The vehicles around the rider, 28 points long and gliding (TG-8).
//
// On its own so the map around it does not render with every frame of theirs.
// ============================================================

import React, { useMemo, useState } from 'react';
import { Pressable } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Text } from '@tricigo/ui/Text';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import {
  estimateVehicleEtaMinutes, formatVehicleDistance, formatVehicleEtaMinutes, haversineDistance, triggerSelection,
  type GeoPoint, type MapThemeTokens,
} from '@tricigo/utils';
import { useAnimatedVehicles } from '@/hooks/useAnimatedVehicles';
import { isFinitePoint } from '@/lib/mapGeometry';
import { getMapboxGL } from '@/lib/mapbox';
import { FLOOR } from './mapStyle';
import { VEHICLE_ICON_LAYOUT, vehicleMarker } from './vehicleMarker';

export interface NearbyVehicleMarker {
  driver_profile_id: string;
  latitude: number;
  longitude: number;
  vehicle_type: string;
  heading?: number | null;
}

const STYLE = {
  ...VEHICLE_ICON_LAYOUT,
  // Five drivers waiting on the same corner made one heap on the pickup. The ones with no room
  // come back when the rider zooms in.
  iconAllowOverlap: false,
  iconPadding: 0,
  iconImage: ['get', 'icon'],
  iconSize: ['get', 'size'],
  iconOpacity: ['get', 'opacity'],
  iconRotate: ['get', 'heading'],
};

/** A vehicle that is fading out left the list already: there is nothing to say about it. */
const GONE_BELOW = 0.6;

export function NearbyVehicles({ vehicles, from, tokens }: {
  vehicles: readonly NearbyVehicleMarker[];
  /** What the distance is measured from. */
  from: GeoPoint | null;
  tokens: MapThemeTokens;
}) {
  const MapboxGL = getMapboxGL();
  const { t } = useTranslation('rider');
  // The driver and not the place: the vehicle keeps moving, and its bubble goes with it.
  const [tapped, setTapped] = useState<string | null>(null);

  const targets = useMemo(() => vehicles.map((v) => ({
    id: v.driver_profile_id,
    latitude: v.latitude,
    longitude: v.longitude,
    heading: v.heading ?? 0,
    vehicleType: v.vehicle_type || 'auto',
  })), [vehicles]);
  const drawn = useAnimatedVehicles(targets, useReducedMotion(true));

  const shape = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: drawn.map((v) => {
      const marker = vehicleMarker(v.vehicleType, 'nearby');
      return {
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [v.longitude, v.latitude] },
        properties: {
          id: v.id,
          icon: marker.image,
          size: marker.iconSize,
          heading: marker.turnBy === null ? 0 : (v.heading + marker.turnBy + 360) % 360,
          opacity: v.opacity,
        },
      };
    }),
  }), [drawn]);

  // From the list of now: it goes away on its own when that driver leaves. The bubble stands on
  // the vehicle as it is drawn, and the distance is from the position the server gave.
  const live = tapped === null ? null : vehicles.find((v) => v.driver_profile_id === tapped);
  const onMap = live ? drawn.find((v) => v.id === tapped) ?? live : null;
  const metres = live && from && isFinitePoint(live) ? haversineDistance(from, live) : null;
  const eta = formatVehicleEtaMinutes(estimateVehicleEtaMinutes(metres));
  const distance = formatVehicleDistance(metres);
  const text = eta ? t('map.vehicle_eta', { eta }) : distance ? t('map.vehicle_distance', { distance }) : null;

  if (!MapboxGL || shape.features.length === 0) return null;
  return (
    <>
      <MapboxGL.ShapeSource
        id="nearby-vehicles"
        shape={shape}
        onPress={(e: { features?: Array<{ properties?: { id?: unknown; opacity?: unknown } }> }) => {
          const { id, opacity } = e.features?.[0]?.properties ?? {};
          if (typeof id !== 'string' || !id || (typeof opacity === 'number' && opacity < GONE_BELOW)) return;
          void triggerSelection();
          // The same one again closes it.
          setTapped((open) => (open === id ? null : id));
        }}
      >
        <MapboxGL.SymbolLayer id="nearby-icons" belowLayerID={FLOOR.nearby} style={STYLE} />
      </MapboxGL.ShapeSource>

      {onMap && text && (
        <MapboxGL.MarkerView id="vehicle-callout" coordinate={[onMap.longitude, onMap.latitude]} anchor={{ x: 0.5, y: 1 }}>
          <Pressable
            onPress={() => setTapped(null)}
            accessibilityRole="button"
            accessibilityLabel={`${text}. ${t('map.dismiss_callout', { defaultValue: 'Cerrar' })}`}
            style={{
              // Half the vehicle and some air.
              marginBottom: 18,
              minHeight: 44,
              justifyContent: 'center',
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: tokens.pickup.rim,
              backgroundColor: tokens.pickup.disc,
            }}
          >
            <Text variant="label" maxFontSizeMultiplier={1.3} style={{ fontSize: 13, lineHeight: 17, fontWeight: '600', color: tokens.pickup.dot }}>
              {text}
            </Text>
          </Pressable>
        </MapboxGL.MarkerView>
      )}
    </>
  );
}
