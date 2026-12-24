// ============================================================
// The marks of the driver's map that are views (TG-8). Colours and sizes come from mapBrand,
// the same ones the rider's map uses. On the map they go inside `MapAnnotation`.
// ============================================================

import React from 'react';
import { Image, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Text } from '@tricigo/ui/Text';
import { MAP_PICKUP_SIZE, MAP_THEME, VEHICLE_MARKER_LENGTH, type MapThemeName } from '@tricigo/utils';
import { MAP_MARKER_IMAGES } from '../mapMarkerImages';
import { DROPOFF_PIN, type VehicleIcon } from './mapLayers';

const round = (size: number) => ({
  width: size,
  height: size,
  borderRadius: size / 2,
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
});

/** The pickup of `pickupLayers`, for where there is no map. */
export function PickupMarker({ theme }: { theme: MapThemeName }) {
  const { disc, dot, rim } = MAP_THEME[theme].pickup;
  return (
    <View
      testID="map-pickup"
      style={{ ...round(MAP_PICKUP_SIZE.disc), backgroundColor: disc, borderWidth: MAP_PICKUP_SIZE.rim, borderColor: rim }}
    >
      <View style={{ ...round(MAP_PICKUP_SIZE.dot), backgroundColor: dot }} />
    </View>
  );
}

/** The passenger's own position on the way to the pickup. */
export function RiderMarker({ theme, accessibilityLabel }: { theme: MapThemeName; accessibilityLabel: string }) {
  const { fill, ring } = MAP_THEME[theme].self;
  return (
    <View
      testID="map-rider"
      accessibilityLabel={accessibilityLabel}
      style={{ ...round(30), backgroundColor: fill, borderWidth: 3, borderColor: ring }}
    >
      <Ionicons name="person" size={14} color={ring} />
    </View>
  );
}

export const DROPOFF_IMAGE = require('../../../assets/markers/map-dropoff.png');

/** The destination, the same image the map draws. */
export function DropoffPin() {
  return <Image testID="map-dropoff" source={DROPOFF_IMAGE} style={{ width: DROPOFF_PIN.width, height: DROPOFF_PIN.height }} />;
}

/** The driver's vehicle as `OWN_VEHICLE_LAYER` draws it, for where there is no map. */
export function VehicleMarker({ icon, heading }: Pick<VehicleIcon, 'icon' | 'heading'>) {
  // Every drawing is as tall as its file: whole in this box, it is as long as on the map.
  const length = VEHICLE_MARKER_LENGTH.trip;
  return (
    <Image
      testID="map-vehicle"
      source={MAP_MARKER_IMAGES[icon]}
      resizeMode="contain"
      style={{ width: length, height: length, transform: [{ rotate: `${heading}deg` }] }}
    />
  );
}

const chip = {
  flexDirection: 'row' as const,
  alignItems: 'center' as const,
  gap: 4,
  height: 28,
  paddingHorizontal: 8,
  borderRadius: 14,
  borderWidth: 1.5,
};
const chipText = { fontSize: 13, lineHeight: 16, fontWeight: '700' as const };

/**
 * How many passengers are asking for a ride in a zone right now, on the top edge of its circle:
 * in the middle it covered the name of the neighbourhood. The map puts the centre of a view on
 * its place, so the air under the number is what lifts it.
 */
export function DemandCount({ theme, count, radius }: { theme: MapThemeName; count: number; radius: number }) {
  const { base, halo } = MAP_THEME[theme];
  return (
    <View style={{ height: 2 * radius + chip.height }}>
      <View testID="map-demand" style={{ ...chip, backgroundColor: base.labelHalo, borderColor: halo.color }}>
        <Ionicons name="person" size={12} color={base.labelStrong} />
        <Text maxFontSizeMultiplier={1.4} style={{ ...chipText, color: base.labelStrong }}>{count > 99 ? '99+' : count}</Text>
      </View>
    </View>
  );
}

/**
 * Where rides usually start (solid, like the pickup) or end (outlined, like the pin), from
 * the last 90 days. It does not move: it is not something happening now.
 */
export function PopularPlace({ theme, type, count }: { theme: MapThemeName; type: 'pickup' | 'dropoff'; count: number }) {
  const { base, pickup } = MAP_THEME[theme];
  const solid = type === 'pickup';
  const ink = solid ? pickup.dot : base.labelStrong;
  return (
    <View
      testID="map-popular"
      style={{ ...chip, backgroundColor: solid ? pickup.disc : base.labelHalo, borderColor: solid ? pickup.rim : base.label }}
    >
      <Ionicons name={solid ? 'radio-button-on' : 'location'} size={14} color={ink} />
      <Text maxFontSizeMultiplier={1.4} style={{ ...chipText, color: ink }}>{count > 99 ? '99+' : count}</Text>
    </View>
  );
}
