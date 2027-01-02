// ============================================================
// The ride on the map: the lines and the vehicle that drives on them (TG-8).
//
// They are one component because they are one animation. The vehicle glides between two
// positions along the street, and the line behind it goes away under it at the same time,
// from the same number. The map around them (camera, pins, base) does not render while they
// move.
// ============================================================

import React, { useEffect, useMemo, useState } from 'react';
import { AppState, PixelRatio, View } from 'react-native';
import { MAP_ROUTE, type MapThemeTokens } from '@tricigo/utils';
import { Text } from '@tricigo/ui/Text';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { useMotionLevel } from '@tricigo/ui/motion';
import { useVehicleGlide } from '@/hooks/useVehicleGlide';
import type { LabelSide } from '@/lib/markerSpacing';
import type { RoutePath, VehicleShown, VehicleTrack } from '@/lib/vehicleTrack';
import { getMapboxGL } from '@/lib/mapbox';
import { MOTO_DEPORTIVA_GLOW_IMAGE } from '../mapMarkerImages';
import { ApproachStrokes, TripStrokes } from './RouteStrokes';
import { FLOOR } from './mapStyle';
import { VEHICLE_ICON_LAYOUT, type VehicleMarker } from './vehicleMarker';

export interface VehicleLabel {
  text: string;
  accessibilityLabel: string;
  side: LabelSide;
}

interface TripLayersProps {
  tokens: MapThemeTokens;
  track: VehicleTrack | null;
  marker: VehicleMarker;
  /** Below 1 while the position is the one the phone had saved. */
  opacity: number;
  trip: RoutePath | null;
  /** The driver's way to the pickup. */
  approach: RoutePath | null;
  /** The passenger is on board: the trip is the wide line, and what is behind is not drawn. */
  travelling: boolean;
  /** Metres in one point of the screen, to hide the line in steps nobody can see. */
  metresPerPoint: number;
  label: VehicleLabel | null;
  onPressVehicle: () => void;
}

/** Under a vehicle 44 points long, a step of three is invisible, and the line is drawn again 1 or 2 times a second, not 30. */
const TRIM_STEP_PT = 3;

/** Share of the line behind the vehicle. */
function behindShare(path: RoutePath | null, shown: VehicleShown | null, track: VehicleTrack | null, stepM: number): number {
  if (!path) return 0;
  // For one render after the line changed, the vehicle on screen still belongs to the old one.
  const metres = shown?.path === path ? shown.behindM : track?.path === path ? track.behindM : 0;
  return Math.min(1, (Math.floor(metres / stepM) * stepM) / path.lengthM);
}

export function TripLayers({
  tokens, track, marker, opacity, trip, approach, travelling, metresPerPoint, label, onPressVehicle,
}: TripLayersProps) {
  // Where the driver is informs, so it glides on every phone that did not ask for less; the halo decorates.
  const shown = useVehicleGlide(track, useReducedMotion());
  const still = useMotionLevel() === 'basic';
  // Halved or doubled with the zoom, never by a hair: every new value sends the three strokes to the phone again.
  const stepM = Math.max(1, 2 ** Math.floor(Math.log2(TRIM_STEP_PT * metresPerPoint)));

  return (
    <>
      {trip && (
        <TripStrokes
          path={trip}
          stroke={travelling ? MAP_ROUTE.active : MAP_ROUTE.preview}
          tokens={tokens}
          behind={travelling ? behindShare(trip, shown, track, stepM) : 0}
        />
      )}
      {approach && (
        <ApproachStrokes path={approach} stroke={MAP_ROUTE.approach} tokens={tokens} behind={behindShare(approach, shown, track, stepM)} />
      )}
      {shown && (
        <VehicleLayers
          tokens={tokens} shown={shown} marker={marker} opacity={opacity} label={label} pulse={!still} onPress={onPressVehicle}
        />
      )}
    </>
  );
}

const SOURCE = 'driver-marker-src';

function VehicleLayers({ tokens, shown, marker, opacity, label, pulse, onPress }: {
  tokens: MapThemeTokens;
  shown: VehicleShown;
  marker: VehicleMarker;
  opacity: number;
  label: VehicleLabel | null;
  pulse: boolean;
  onPress: () => void;
}) {
  const MapboxGL = getMapboxGL();
  const { latitude, longitude } = shown.position;
  const heading = marker.turnBy === null ? 0 : ((shown.heading ?? 0) + marker.turnBy + 360) % 360;
  const shape = useMemo(() => ({
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [longitude, latitude] },
    properties: { heading, icon: marker.image },
  }), [longitude, latitude, heading, marker.image]);
  // Mapbox sends a style to the phone whenever it is another object: these change with the ride, not with the vehicle.
  const styles = useMemo(() => ({
    icon: {
      ...VEHICLE_ICON_LAYOUT, iconImage: ['get', 'icon'], iconSize: marker.iconSize, iconRotate: ['get', 'heading'], iconOpacity: opacity,
    },
    // Around the moto's own box, so it takes the moto's size.
    glow: {
      ...VEHICLE_ICON_LAYOUT, iconIgnorePlacement: true, iconImage: MOTO_DEPORTIVA_GLOW_IMAGE, iconSize: marker.iconSize,
      iconRotate: ['get', 'heading'], iconOpacity: opacity,
    },
  }), [marker, opacity]);

  return (
    <>
      {/* The halo, the glow and the vehicle read one source: every position reaches the three together. */}
      <MapboxGL.ShapeSource id={SOURCE} shape={shape} onPress={onPress}>
        {!marker.glow && <Halo tokens={tokens} opacity={opacity} pulse={pulse} radius={marker.radius} />}
        {/* Under the trip and the street names (TG-66). */}
        {marker.glow && (
          <MapboxGL.SymbolLayer key="driver-marker-glow" id="driver-marker-glow" belowLayerID={FLOOR.ground} style={styles.glow} />
        )}
        <MapboxGL.SymbolLayer key="driver-marker-icon" id="driver-marker-icon" belowLayerID={FLOOR.vehicle} style={styles.icon} />
      </MapboxGL.ShapeSource>
      {label && <VehicleLabelView tokens={tokens} label={label} at={[longitude, latitude]} reach={marker.radius} />}
    </>
  );
}

const BREATH_MS = 1_300;

/**
 * Two soft discs under the vehicle. The outer one breathes: Mapbox grows it and shrinks it, so
 * there are two renders per breath and not one per frame, and it rests in between.
 */
function Halo({ tokens, opacity, pulse, radius }: { tokens: MapThemeTokens; opacity: number; pulse: boolean; radius: number }) {
  const MapboxGL = getMapboxGL();
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (!pulse) {
      setWide(false);
      return;
    }
    let back: ReturnType<typeof setTimeout> | null = null;
    const breathe = () => {
      if (AppState.currentState === 'background') return;
      setWide(true);
      back = setTimeout(() => setWide(false), BREATH_MS);
    };
    breathe();
    const timer = setInterval(breathe, BREATH_MS * 3);
    return () => {
      clearInterval(timer);
      if (back) clearTimeout(back);
    };
  }, [pulse]);

  const { inner, outer } = useMemo(() => {
    const disc = { circleColor: tokens.halo.color, circleOpacity: tokens.halo.opacity * opacity, circlePitchAlignment: 'map' };
    return {
      inner: { ...disc, circleRadius: radius + 5 },
      outer: { ...disc, circleRadiusTransition: { duration: BREATH_MS, delay: 0 }, circleRadius: radius + (wide ? 18 : 13) },
    };
  }, [tokens, opacity, radius, wide]);

  return (
    <>
      <MapboxGL.CircleLayer id="driver-pulse-circle" sourceID={SOURCE} belowLayerID={FLOOR.halo} style={outer} />
      <MapboxGL.CircleLayer id="driver-halo-circle" sourceID={SOURCE} belowLayerID={FLOOR.halo} style={inner} />
    </>
  );
}

/** The point of the label that touches the vehicle, and the air between them. */
const ANCHOR: Record<LabelSide, { anchor: { x: number; y: number }; gap: 'marginBottom' | 'marginTop' | 'marginLeft' | 'marginRight' }> = {
  above: { anchor: { x: 0.5, y: 1 }, gap: 'marginBottom' },
  below: { anchor: { x: 0.5, y: 0 }, gap: 'marginTop' },
  right: { anchor: { x: 0, y: 0.5 }, gap: 'marginLeft' },
  left: { anchor: { x: 1, y: 0.5 }, gap: 'marginRight' },
};

/** Bigger letters than this would cover the street the label talks about. The minutes are also in the card below the map. */
const LABEL_FONT_SCALE = 1.3;

/** Size of the label on the screen, close enough to keep it off the pins. */
export function vehicleLabelSize(text: string): { width: number; height: number } {
  const scale = Math.min(LABEL_FONT_SCALE, PixelRatio.getFontScale());
  return { width: 22 + text.length * 8 * scale, height: 14 + 17 * scale };
}

function VehicleLabelView({ tokens, label, at, reach }: { tokens: MapThemeTokens; label: VehicleLabel; at: [number, number]; reach: number }) {
  const MapboxGL = getMapboxGL();
  const { anchor, gap } = ANCHOR[label.side];
  return (
    // A new one when it changes sides: the anchor of a view that is already on the map does not move with it.
    <MapboxGL.MarkerView key={label.side} id="driver-eta-bubble" coordinate={at} anchor={anchor} allowOverlap>
      <View
        accessible
        accessibilityLabel={label.accessibilityLabel}
        pointerEvents="none"
        style={{
          [gap]: reach + 3,
          // The strongest thing on the map after the route: the inverse of its land.
          backgroundColor: tokens.pickup.disc,
          paddingHorizontal: 10,
          paddingVertical: 6,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: tokens.pickup.rim,
        }}
      >
        <Text variant="label" maxFontSizeMultiplier={LABEL_FONT_SCALE} style={{ fontSize: 13, lineHeight: 17, fontWeight: '600', color: tokens.pickup.dot }}>
          {label.text}
        </Text>
      </View>
    </MapboxGL.MarkerView>
  );
}
