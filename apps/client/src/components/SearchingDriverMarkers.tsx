// ============================================================
// TriciGo — SearchingDriverMarkers
// The drivers who are looking at the ride, on the map of the search: their face,
// or the moto over the orange glow in a Moto Deportiva ride (TG-66).
// ============================================================

import React, { useEffect, useMemo, useRef } from 'react';
import { View, Animated, StyleSheet } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { Avatar } from '@tricigo/ui/Avatar';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { formatRating, driverMarkerLook, MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import type { SearchingDriverPresence } from '@tricigo/types';
import { isFinitePoint } from '@/lib/mapGeometry';
import { getMapboxGL, toLngLat as toCoord } from '@/lib/mapbox';
import { MOTO_DEPORTIVA_GLOW_IMAGE } from './mapMarkerImages';
import { FLOOR } from './map/mapStyle';
import { VEHICLE_ICON_LAYOUT, vehicleMarker } from './map/vehicleMarker';

interface SearchingDriverMarkersProps {
  drivers: SearchingDriverPresence[];
  acceptedDriverId: string | null;
  /** The ride's driver marker type. A Moto Deportiva ride shows its pilots
   *  as the moto over the orange glow instead of avatars (TG-66). */
  markerType?: string;
  theme?: MapThemeName;
}

/** Individual driver marker with entry/exit animations */
function DriverMarker({
  driver,
  isAccepted,
  index,
  hasAcceptedDriver,
  theme,
}: {
  driver: SearchingDriverPresence;
  isAccepted: boolean;
  index: number;
  hasAcceptedDriver: boolean;
  theme: MapThemeName;
}) {
  const MapboxGL = getMapboxGL();
  const { t } = useTranslation('rider');
  const reducedMotion = useReducedMotion();
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.5)).current;
  const exitRan = useRef(false);

  useEffect(() => {
    // One after the other: fade in and grow.
    const entry = Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 1, duration: reducedMotion ? 0 : 300, useNativeDriver: true }),
      reducedMotion
        ? Animated.timing(scaleAnim, { toValue: 1, duration: 0, useNativeDriver: true })
        : Animated.spring(scaleAnim, { toValue: 1, friction: 6, tension: 80, useNativeDriver: true }),
    ]);
    const timer = setTimeout(() => entry.start(), reducedMotion ? 0 : index * 80);
    return () => {
      clearTimeout(timer);
      entry.stop();
    };
    // Where it was in the list when it came in: leaving the list does not replay it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fadeAnim, scaleAnim, reducedMotion]);

  // Somebody accepted: that one stays, and the others leave.
  useEffect(() => {
    if (!hasAcceptedDriver) {
      // That accept was lost (another one had the ride, or nobody): they are looking at it again.
      if (exitRan.current) {
        exitRan.current = false;
        Animated.parallel([
          Animated.timing(fadeAnim, { toValue: 1, duration: reducedMotion ? 0 : 300, useNativeDriver: true }),
          Animated.timing(scaleAnim, { toValue: 1, duration: reducedMotion ? 0 : 300, useNativeDriver: true }),
        ]).start();
      }
      return;
    }
    if (exitRan.current) return;
    exitRan.current = true;
    if (isAccepted) {
      if (reducedMotion) return;
      Animated.sequence([
        Animated.spring(scaleAnim, { toValue: 1.2, damping: 12, stiffness: 250, useNativeDriver: true }),
        Animated.spring(scaleAnim, { toValue: 1, damping: 20, stiffness: 200, useNativeDriver: true }),
      ]).start();
      return;
    }
    Animated.parallel([
      Animated.timing(fadeAnim, { toValue: 0, duration: reducedMotion ? 0 : 300, useNativeDriver: true }),
      Animated.timing(scaleAnim, { toValue: 0.3, duration: reducedMotion ? 0 : 300, useNativeDriver: true }),
    ]).start();
  }, [hasAcceptedDriver, isAccepted, reducedMotion, fadeAnim, scaleAnim]);

  if (!MapboxGL || !isFinitePoint(driver.location)) return null;

  const { pickup, route } = MAP_THEME[theme];

  return (
    // A MarkerView, not a PointAnnotation: that one keeps on Android the picture of the first
    // frame, and the first frame of these is transparent and at half its size.
    <MapboxGL.MarkerView id={`searching-driver-${driver.driverId}`} coordinate={toCoord(driver.location)} allowOverlap>
      <Animated.View pointerEvents="none" style={{ opacity: fadeAnim, transform: [{ scale: scaleAnim }] }}>
        <View style={[styles.face, { borderColor: isAccepted ? route.center : pickup.rim, backgroundColor: pickup.disc }]}>
          <Avatar uri={driver.avatarUrl} name={driver.name} size={36} decorative />
        </View>
        <View style={[styles.rating, { backgroundColor: pickup.disc, borderColor: pickup.rim }]}>
          <Text variant="badge" maxFontSizeMultiplier={1.2} style={{ color: pickup.dot }}>
            {formatRating(driver.rating, t('rating_new', { ns: 'common', defaultValue: 'Nuevo' }))}
          </Text>
        </View>
      </Animated.View>
    </MapboxGL.MarkerView>
  );
}

/**
 * Moto Deportiva pilots reviewing the ride: the moto over the soft orange
 * glow, the marker the rider then follows (TG-66). Drawn with layers: a
 * view sits above the whole map, and the glow has to sit under the street
 * names and the route. Once a pilot accepts, only that one stays. Presence
 * carries no heading, so the moto points north.
 */
function MotoDeportivaSearchMarkers({
  drivers,
  acceptedDriverId,
}: {
  drivers: SearchingDriverPresence[];
  acceptedDriverId: string | null;
}) {
  const MapboxGL = getMapboxGL();
  // The size the one who accepts will have, so nothing jumps.
  const marker = vehicleMarker('moto_deportiva', 'trip');
  const shape = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: drivers
      .filter((d) => (acceptedDriverId === null || d.driverId === acceptedDriverId) && isFinitePoint(d.location))
      .map((d) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: toCoord(d.location) },
        properties: {},
      })),
  }), [drivers, acceptedDriverId]);

  if (!MapboxGL || shape.features.length === 0) return null;
  return (
    <MapboxGL.ShapeSource id="searching-moto-deportiva" shape={shape}>
      <MapboxGL.SymbolLayer
        id="searching-moto-deportiva-glow"
        belowLayerID={FLOOR.ground}
        style={{ ...VEHICLE_ICON_LAYOUT, iconIgnorePlacement: true, iconImage: MOTO_DEPORTIVA_GLOW_IMAGE, iconSize: marker.iconSize }}
      />
      <MapboxGL.SymbolLayer
        id="searching-moto-deportiva-icon"
        belowLayerID={FLOOR.vehicle}
        style={{ ...VEHICLE_ICON_LAYOUT, iconImage: marker.image, iconSize: marker.iconSize }}
      />
    </MapboxGL.ShapeSource>
  );
}

/** Mount it once the map's style is loaded, like everything else on the map. */
export function SearchingDriverMarkers({ drivers, acceptedDriverId, markerType, theme = 'light' }: SearchingDriverMarkersProps) {
  if (!getMapboxGL() || drivers.length === 0) return null;

  if (driverMarkerLook(markerType).glow) {
    return <MotoDeportivaSearchMarkers drivers={drivers} acceptedDriverId={acceptedDriverId} />;
  }

  return (
    <>
      {drivers.map((driver, index) => (
        <DriverMarker
          key={driver.driverId}
          driver={driver}
          index={index}
          isAccepted={driver.driverId === acceptedDriverId}
          hasAcceptedDriver={acceptedDriverId !== null}
          theme={theme}
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  face: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 3,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rating: {
    alignSelf: 'center',
    marginTop: -7,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 8,
    borderWidth: 1,
  },
});
