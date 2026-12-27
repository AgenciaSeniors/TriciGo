// ============================================================
// The layers of the driver's map on the phone, with @rnmapbox/maps (TG-8).
//
// All of them stay mounted for as long as the map does, with an empty shape when there is
// nothing to draw. Mapbox stacks layers in the order they arrive: one that mounts later goes
// on top of the vehicle, and one of the style's own that unmounts is deleted from the map.
// ============================================================

import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, View } from 'react-native';
import { useSampledAnimatedValues } from '@tricigo/ui/hooks/useSampledAnimatedValues';
import { Motion } from '@tricigo/ui/motion';
import { camelPaint, mapBasePaint, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import type { DemandHotspot, NearbyVehicle } from '@tricigo/types';
import { loadNativeMapbox } from '@/lib/nativeMapbox';
import { DROPOFF_IMAGE } from './MapMarkers';
import {
  DROPOFF_LAYER,
  DROPOFF_PIN,
  EMPTY_SHAPE,
  FIRST_NAMES_LAYER,
  NEARBY_LAYER,
  OWN_VEHICLE_LAYER,
  buildingsLayer,
  demandLayers,
  demandShape,
  haloDiscLayer,
  haloWaveLayer,
  lineShape,
  nearbyShape,
  ownVehicleShape,
  pickupLayers,
  pointShape,
  puckLayer,
  routeLayers,
  toPosition,
  type MapLayer,
  type RouteSlot,
} from './mapLayers';
import { shareAlong, type MeasuredRoute } from './routeGeometry';
import { useVehicleFrame, type VehicleTracker } from './vehicleTracker';

const MapboxGL: any = loadNativeMapbox();

const COMPONENT = {
  background: 'BackgroundLayer',
  fill: 'FillLayer',
  line: 'LineLayer',
  circle: 'CircleLayer',
  symbol: 'SymbolLayer',
  'fill-extrusion': 'FillExtrusionLayer',
} as const;

function Layer({ layer, ...source }: { layer: MapLayer; sourceID: string; sourceLayerID?: string }) {
  const NativeLayer = MapboxGL[COMPONENT[layer.type]];
  return (
    <NativeLayer
      id={layer.id}
      {...source}
      belowLayerID={layer.underNames && FIRST_NAMES_LAYER}
      filter={layer.filter}
      minZoomLevel={layer.minzoom}
      style={camelPaint({ ...layer.layout, ...layer.paint })}
    />
  );
}

/**
 * The base map in the brand's colours, over layers Mapbox's style already has. The colours come
 * at once: by default they fade in from Mapbox's greys.
 */
export const BasePaint = memo(function BasePaint({ theme }: { theme: MapThemeName }) {
  return mapBasePaint(theme).map(({ id, type, paint }) => {
    const NativeLayer = MapboxGL[COMPONENT[type]];
    const colours = camelPaint(paint);
    const atOnce = Object.fromEntries(Object.keys(colours).map((name) => [`${name}Transition`, { duration: 0, delay: 0 }]));
    return <NativeLayer key={id} id={id} existing style={{ ...colours, ...atOnce }} />;
  });
});

export const Buildings = memo(function Buildings({ theme }: { theme: MapThemeName }) {
  return <Layer layer={buildingsLayer(theme)} sourceID="composite" sourceLayerID="building" />;
});

// ── Route ────────────────────────────────────────────────────

/** Time for the phone to have a new line ready before it takes the place of the old one. */
const SWAP_MS = 120;

interface Slots {
  a: MeasuredRoute | null;
  b: MeasuredRoute | null;
  shown: RouteSlot;
}

/**
 * The line, starting under the vehicle. A line and what is cut from it reach the map apart, the
 * line a few frames later: with only one, a new route appeared for an instant over the part of
 * the old one that was already driven. The new one is loaded out of sight and takes its place.
 */
export function RouteLine({ route, tracker, theme }: { route: MeasuredRoute | null; tracker: VehicleTracker; theme: MapThemeName }) {
  const [slots, setSlots] = useState<Slots>({ a: route, b: null, shown: 'a' });
  const current = slots[slots.shown];
  useEffect(() => {
    if (route === current) return undefined;
    if (!route || !current) {
      setSlots((before) => ({ ...before, [before.shown]: route }));
      return undefined;
    }
    const hidden: RouteSlot = slots.shown === 'a' ? 'b' : 'a';
    setSlots((before) => ({ ...before, [hidden]: route }));
    const timer = setTimeout(() => setSlots((before) => ({ ...before, shown: hidden })), SWAP_MS);
    return () => clearTimeout(timer);
    // Only a new route starts a change; `current` is the one it finds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route]);
  return (['a', 'b'] as const).map((slot) => (
    <RouteSource key={slot} slot={slot} line={slots[slot]} shown={slot === slots.shown} tracker={tracker} theme={theme} />
  ));
}

interface RouteSlotProps {
  slot: RouteSlot;
  line: MeasuredRoute | null;
  shown: boolean;
  tracker: VehicleTracker;
  theme: MapThemeName;
}

/**
 * The line itself. @rnmapbox/maps writes the whole of it as text every time its source renders:
 * with the vehicle's frame here, a long route was 3 MB a second.
 */
const RouteSource = memo(function RouteSource(props: RouteSlotProps) {
  const { slot, line } = props;
  const shape = useMemo(() => (line ? lineShape(line) : EMPTY_SHAPE), [line]);
  return (
    <MapboxGL.ShapeSource id={`driver-route-${slot}`} shape={shape} lineMetrics>
      <RouteStrokes {...props} />
    </MapboxGL.ShapeSource>
  );
});

/** How it is drawn, and how much of it is behind the vehicle: this is what changes in every frame. */
function RouteStrokes({ slot, line, shown, tracker, theme }: RouteSlotProps) {
  useVehicleFrame(tracker);
  const driven = line ? shareAlong(line, tracker.drivenM(line)) : 0;
  return routeLayers(theme, shown && line ? line.kind : null, slot, driven).map((layer) => (
    <Layer key={layer.id} layer={layer} sourceID={`driver-route-${slot}`} />
  ));
}

// ── Places ───────────────────────────────────────────────────

const place = (point: GeoPoint | null) => (point ? pointShape(point) : EMPTY_SHAPE);

/** The pickup and the destination, over the route and under the vehicles. */
export const TripPlaces = memo(function TripPlaces({ pickup, dropoff, theme }: {
  pickup: GeoPoint | null;
  dropoff: GeoPoint | null;
  theme: MapThemeName;
}) {
  return (
    <>
      <MapboxGL.Images images={{ [DROPOFF_PIN.image]: DROPOFF_IMAGE }} />
      <MapboxGL.ShapeSource id="driver-pickup" shape={place(pickup)}>
        {pickupLayers(theme).map((layer) => <Layer key={layer.id} layer={layer} sourceID="driver-pickup" />)}
      </MapboxGL.ShapeSource>
      <MapboxGL.ShapeSource id="driver-dropoff" shape={place(dropoff)}>
        <Layer layer={DROPOFF_LAYER} sourceID="driver-dropoff" />
      </MapboxGL.ShapeSource>
    </>
  );
});

/**
 * A view drawn on the map, over all its layers. The phone takes a picture of ONE native view:
 * React Native lifts the texts out of a view that is only a coloured box, and then Android kept
 * the number of a stop without its circle and iOS the circle without its number. A view that
 * does not collapse holds them together.
 */
export function MapAnnotation({ id, at, children }: { id: string; at: GeoPoint; children: React.ReactElement }) {
  return (
    <MapboxGL.PointAnnotation id={id} coordinate={toPosition(at)}>
      <View collapsable={false}>{children}</View>
    </MapboxGL.PointAnnotation>
  );
}

// ── Vehicles ─────────────────────────────────────────────────

/** The other drivers in line, seen from above. */
export const NearbyVehicles = memo(function NearbyVehicles({ vehicles }: { vehicles: readonly NearbyVehicle[] | undefined }) {
  const lastHeading = useRef(new Map<string, number>()).current;
  const shape = useMemo(() => nearbyShape(vehicles ?? [], lastHeading), [vehicles, lastHeading]);
  return (
    <MapboxGL.ShapeSource id="driver-nearby" shape={shape}>
      <Layer layer={NEARBY_LAYER} sourceID="driver-nearby" />
    </MapboxGL.ShapeSource>
  );
});

const OWN_SOURCE = 'driver-vehicle';

/** The driver's own vehicle, over everything else, with its halo. */
export function OwnVehicle({ tracker, type, theme, still }: {
  tracker: VehicleTracker;
  type: string | null | undefined;
  theme: MapThemeName;
  /** "Reduce motion", or a phone that cannot take it: the halo does not beat. */
  still: boolean;
}) {
  const frame = useVehicleFrame(tracker);
  return (
    <MapboxGL.ShapeSource id={OWN_SOURCE} shape={ownVehicleShape(frame, type)}>
      <Layer layer={haloDiscLayer(theme)} sourceID={OWN_SOURCE} />
      <HaloWave theme={theme} beating={!still && frame !== null} />
      <Layer layer={puckLayer(theme)} sourceID={OWN_SOURCE} />
      <Layer layer={OWN_VEHICLE_LAYER} sourceID={OWN_SOURCE} />
    </MapboxGL.ShapeSource>
  );
}

const WAVE_MS = 1800;
/** Ten times a second is enough: Mapbox eases the circle from one size to the next. */
const WAVE_SAMPLE_MS = 100;

const HaloWave = memo(function HaloWave({ theme, beating }: { theme: MapThemeName; beating: boolean }) {
  const wave = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!beating) return undefined;
    const beat = Motion.loop(
      Motion.timing(wave, { toValue: 1, duration: WAVE_MS, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    beat.start();
    return () => beat.stop();
  }, [beating, wave]);
  const sampled = useSampledAnimatedValues({ wave }, { wave: 0 }, WAVE_SAMPLE_MS);
  return <Layer layer={haloWaveLayer(theme, beating ? sampled.wave : null)} sourceID={OWN_SOURCE} />;
});

// ── Demand ───────────────────────────────────────────────────

export const DemandZones = memo(function DemandZones({ zones, theme }: { zones: readonly DemandHotspot[] | undefined; theme: MapThemeName }) {
  const shape = useMemo(() => demandShape(zones ?? []), [zones]);
  return (
    <MapboxGL.ShapeSource id="driver-demand" shape={shape}>
      {demandLayers(theme).map((layer) => <Layer key={layer.id} layer={layer} sourceID="driver-demand" />)}
    </MapboxGL.ShapeSource>
  );
});
