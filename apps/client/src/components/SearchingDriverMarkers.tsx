// ============================================================
// TriciGo — SearchingDriverMarkers
// Renders animated avatar markers for drivers reviewing the
// ride request on the native Mapbox map.
// ============================================================

import React, { useEffect, useMemo, useRef } from 'react';
import { View, Image, Animated, StyleSheet } from 'react-native';
import { Text } from '@tricigo/ui/Text';
import { getInitials, formatRating, driverMarkerLook, MAP_STYLE_FIRST_LABEL_LAYER_ID } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n';
import { colors } from '@tricigo/theme';
import type { SearchingDriverPresence } from '@tricigo/types';
import { getMapboxGL, toLngLat as toCoord } from '@/lib/mapbox';
import { MOTO_DEPORTIVA_GLOW_IMAGE, markerVehicleImage } from './mapMarkerImages';

interface SearchingDriverMarkersProps {
  drivers: SearchingDriverPresence[];
  acceptedDriverId: string | null;
  /** The ride's driver marker type. A Moto Deportiva ride shows its pilots
   *  as the moto over the orange glow instead of avatars (TG-66). */
  markerType?: string;
  /** The map style finished loading; layers mounted earlier lose their
   *  paint (see RideMapView). Only the Moto Deportiva markers need it. */
  styleReady?: boolean;
}

/** Same size as RideMapView's driver marker, so the pilot does not change
 *  size when the ride is accepted. */
const DRIVER_ICON_SIZE = 0.85;

/** Individual driver marker with entry/exit animations */
function DriverMarker({
  driver,
  isAccepted,
  index,
  hasAcceptedDriver,
}: {
  driver: SearchingDriverPresence;
  isAccepted: boolean;
  index: number;
  hasAcceptedDriver: boolean;
}) {
  const MapboxGL = getMapboxGL();
  const { t } = useTranslation('rider');
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const scaleAnim = useRef(new Animated.Value(0.5)).current;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  const exitRan = useRef(false);

  useEffect(() => {
    // Staggered entry animation: fade-in + scale-up with index-based delay
    const entryDelay = index * 80;
    const timer = setTimeout(() => {
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 1,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          friction: 6,
          tension: 80,
          useNativeDriver: true,
        }),
      ]).start();
    }, entryDelay);

    // Pulsing border animation
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1.15,
          duration: 1200,
          useNativeDriver: true,
        }),
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        }),
      ]),
    );
    pulse.start();

    return () => {
      clearTimeout(timer);
      pulse.stop();
    };
  }, [fadeAnim, scaleAnim, pulseAnim, index]);

  // Exit/highlight animation when a driver is accepted
  useEffect(() => {
    if (!hasAcceptedDriver || exitRan.current) return;
    exitRan.current = true;

    if (isAccepted) {
      // Accepted driver: highlight pulse — scale to 1.2 then spring back to 1
      Animated.sequence([
        Animated.spring(scaleAnim, {
          toValue: 1.2,
          damping: 12,
          stiffness: 250,
          useNativeDriver: true,
        }),
        Animated.spring(scaleAnim, {
          toValue: 1,
          damping: 20,
          stiffness: 200,
          useNativeDriver: true,
        }),
      ]).start();
    } else {
      // Non-accepted drivers: fade out + scale down
      Animated.parallel([
        Animated.timing(fadeAnim, {
          toValue: 0,
          duration: 300,
          useNativeDriver: true,
        }),
        Animated.timing(scaleAnim, {
          toValue: 0.3,
          duration: 300,
          useNativeDriver: true,
        }),
      ]).start();
    }
  }, [hasAcceptedDriver, isAccepted, fadeAnim, scaleAnim]);

  if (!MapboxGL) return null;

  const coordinate = toCoord(driver.location);
  if (!Number.isFinite(coordinate[0]) || !Number.isFinite(coordinate[1])) {
    return null;
  }

  const borderColor = isAccepted ? colors.success.DEFAULT : colors.brand.orange;

  return (
    <MapboxGL.PointAnnotation
      id={`searching-driver-${driver.driverId}`}
      coordinate={coordinate}
    >
      <Animated.View
        style={{
          opacity: fadeAnim,
          transform: [{ scale: Animated.multiply(scaleAnim, pulseAnim) }],
        }}
      >
        <View style={[styles.markerContainer, { borderColor }]}>
          {driver.avatarUrl ? (
            <Image
              source={{ uri: driver.avatarUrl }}
              style={styles.avatar}
            />
          ) : (
            <View style={styles.initialsContainer}>
              <Text style={styles.initials}>{getInitials(driver.name)}</Text>
            </View>
          )}
        </View>
        {/* Small rating badge below */}
        <View style={styles.ratingBadge}>
          <Text style={styles.ratingText}>
            {formatRating(driver.rating, t('rating_new', { ns: 'common', defaultValue: 'Nuevo' }))}
          </Text>
        </View>
      </Animated.View>
    </MapboxGL.PointAnnotation>
  );
}

/**
 * Moto Deportiva pilots reviewing the ride: the moto over the soft orange
 * glow, the marker the rider then follows (TG-66). Drawn with layers, not
 * PointAnnotation views: a view sits above the whole map, and the glow has
 * to sit under the street labels and the route. Once a pilot accepts, only
 * that one stays. Presence carries no heading, so the moto points north.
 */
function MotoDeportivaSearchMarkers({
  drivers,
  acceptedDriverId,
  styleReady,
}: {
  drivers: SearchingDriverPresence[];
  acceptedDriverId: string | null;
  styleReady: boolean;
}) {
  const MapboxGL = getMapboxGL();
  const look = driverMarkerLook('moto_deportiva');
  const shape = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: drivers
      .filter((d) => acceptedDriverId === null || d.driverId === acceptedDriverId)
      .map((d) => ({ id: d.driverId, coordinate: toCoord(d.location) }))
      .filter(({ coordinate }) => Number.isFinite(coordinate[0]) && Number.isFinite(coordinate[1]))
      .map(({ id, coordinate }) => ({
        type: 'Feature' as const,
        id,
        geometry: { type: 'Point' as const, coordinates: coordinate },
        properties: {},
      })),
  }), [drivers, acceptedDriverId]);

  if (!MapboxGL || !styleReady || shape.features.length === 0) return null;
  const iconSize = DRIVER_ICON_SIZE * look.scale;

  return (
    <MapboxGL.ShapeSource id="searching-moto-deportiva" shape={shape}>
      <MapboxGL.SymbolLayer
        id="searching-moto-deportiva-glow"
        belowLayerID={MAP_STYLE_FIRST_LABEL_LAYER_ID}
        style={{
          iconImage: MOTO_DEPORTIVA_GLOW_IMAGE,
          iconSize,
          iconAllowOverlap: true,
          iconIgnorePlacement: true,
          iconAnchor: 'center',
          iconRotationAlignment: 'map',
          iconPitchAlignment: 'map',
        }}
      />
      <MapboxGL.SymbolLayer
        id="searching-moto-deportiva-icon"
        style={{
          iconImage: markerVehicleImage('moto_deportiva'),
          iconSize,
          iconAllowOverlap: true,
          iconAnchor: 'center',
          iconRotationAlignment: 'map',
          iconPitchAlignment: 'map',
        }}
      />
    </MapboxGL.ShapeSource>
  );
}

export function SearchingDriverMarkers({
  drivers,
  acceptedDriverId,
  markerType,
  styleReady = false,
}: SearchingDriverMarkersProps) {
  const MapboxGL = getMapboxGL();
  if (!MapboxGL || drivers.length === 0) return null;

  if (driverMarkerLook(markerType).glow) {
    return (
      <MotoDeportivaSearchMarkers
        drivers={drivers}
        acceptedDriverId={acceptedDriverId}
        styleReady={styleReady}
      />
    );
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
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  markerContainer: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2.5,
    overflow: 'hidden',
    backgroundColor: colors.neutral[800],
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 4,
  },
  avatar: {
    width: 31,
    height: 31,
    borderRadius: 16,
  },
  initialsContainer: {
    width: 31,
    height: 31,
    borderRadius: 16,
    backgroundColor: colors.brand.orange,
    alignItems: 'center',
    justifyContent: 'center',
  },
  initials: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  ratingBadge: {
    position: 'absolute',
    bottom: -6,
    alignSelf: 'center',
    backgroundColor: colors.neutral[900],
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: colors.neutral[700],
  },
  ratingText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '600',
  },
});
