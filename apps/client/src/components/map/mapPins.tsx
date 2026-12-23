// ============================================================
// The pins of the rider's maps: pickup, stops and destination (TG-8).
//
// Drawn as layers of the map wherever they do not move: a native view on top of the map
// (PointAnnotation, MarkerView) always covers the vehicle, cannot step aside for it, and on
// Android lost the pulse and the bounce it was given (BUG-307). Only the booking, where a
// pin is dragged with the finger, uses annotations; `PickupPin` and `DropoffPin` are their
// drawings, with the same colours and sizes.
// ============================================================

import React, { useEffect, useMemo, useState } from 'react';
import { AppState, Image, View } from 'react-native';
import { MAP_PICKUP_SIZE, type GeoPoint, type MapThemeName, type MapThemeTokens } from '@tricigo/utils';
import { colors } from '@tricigo/theme';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { DROP_SIZE } from '@/lib/dropShape';
import { getMapboxGL } from '@/lib/mapbox';
import type { ScreenPoint } from '@/lib/mapGeometry';
import type { MarkerBox } from '@/lib/tripCamera';
import type { PinBody } from '@/lib/markerSpacing';
import { FLOOR } from './mapStyle';

const DROPOFF_IMAGE = 'dropoff-drop';

/** Drawn by scripts/generate-rider-map-pins.js from the colours of mapBrand.ts. */
export const MAP_PIN_IMAGES: Record<string, number> = {
  [DROPOFF_IMAGE]: require('../../../assets/markers/dropoff-drop.png'),
  'self-light': require('../../../assets/markers/self-light.png'),
  'self-light-bearing': require('../../../assets/markers/self-light-bearing.png'),
  'self-dark': require('../../../assets/markers/self-dark.png'),
  'self-dark-bearing': require('../../../assets/markers/self-dark-bearing.png'),
};

/** Any square drawing would do: it is not seen (`Room`). */
const ROOM_IMAGE = { name: 'self-light', width: 44 } as const;

export interface MapStop {
  /** The number the rider gave it; it does not change when an earlier stop is done. */
  number: number;
  point: GeoPoint;
  /** The driver is there, or was. */
  done: boolean;
}

const STOP = { radius: 13, rim: 2.5 } as const;

const PICKUP_BODY = { middle: { x: 0, y: 0 }, radius: MAP_PICKUP_SIZE.disc / 2, side: 1 } as const;
const STOP_BODY = { middle: { x: 0, y: 0 }, radius: STOP.radius + STOP.rim, side: 1 } as const;
const DROPOFF_BODY = { middle: { x: 0, y: -DROP_SIZE.height / 2 }, radius: DROP_SIZE.height / 2, side: -1 } as const;

/** The pins as the circles `spreadPins` keeps apart. */
export function pinBodies(pins: { pickup?: GeoPoint | null; stops: readonly MapStop[]; dropoff?: GeoPoint | null }): PinBody[] {
  return [
    ...(pins.pickup ? [{ id: 'pickup', point: pins.pickup, ...PICKUP_BODY }] : []),
    ...pins.stops.map((stop) => ({ id: `stop-${stop.number}`, point: stop.point, ...STOP_BODY })),
    ...(pins.dropoff ? [{ id: 'dropoff', point: pins.dropoff, ...DROPOFF_BODY }] : []),
  ];
}

/** What a pin takes up around its coordinate once it stepped aside, for the camera. */
export function pinBox(body: PinBody, offset: ScreenPoint = { x: 0, y: 0 }): MarkerBox {
  const x = body.middle.x + offset.x;
  const y = body.middle.y + offset.y;
  // The drop is narrower than the circle around it.
  const wide = body.id === 'dropoff' ? DROP_SIZE.width / 2 : body.radius;
  return { left: wide - x, right: wide + x, top: body.radius - y, bottom: body.radius + y };
}

const pointShape = (p: GeoPoint) => ({
  type: 'Feature' as const,
  geometry: { type: 'Point' as const, coordinates: [p.longitude, p.latitude] },
  properties: {},
});

/** How far a pin stands from its point, and how long it takes to step there. Mapbox moves it: no render in between. */
interface Aside {
  transition: { duration: number; delay: number };
  translate: [number, number];
}

function useAside(offset: ScreenPoint | undefined, reducedMotion: boolean): Aside {
  const x = offset?.x ?? 0;
  const y = offset?.y ?? 0;
  return useMemo(() => ({ transition: { duration: reducedMotion ? 0 : 700, delay: 0 }, translate: [x, y] }), [x, y, reducedMotion]);
}

interface PinLayersProps {
  tokens: MapThemeTokens;
  pickup?: GeoPoint | null;
  stops: readonly MapStop[];
  dropoff?: GeoPoint | null;
  /** How far each pin is drawn from its point, by id (`spreadPins`). */
  offsets: Record<string, ScreenPoint>;
  /** Ripples around the pickup: somebody is being looked for. */
  searching?: boolean;
}

export const PinLayers = React.memo(function PinLayers({ tokens, pickup, stops, dropoff, offsets, searching = false }: PinLayersProps) {
  const reducedMotion = useReducedMotion();
  const shared = { tokens, reducedMotion };
  return (
    <>
      {pickup && <PickupLayers {...shared} at={pickup} offset={offsets.pickup} searching={searching} />}
      {stops.map((stop) => <StopLayers key={stop.number} {...shared} stop={stop} offset={offsets[`stop-${stop.number}`]} />)}
      {dropoff && <DropoffLayer {...shared} at={dropoff} offset={offsets.dropoff} />}
    </>
  );
});

interface PinProps {
  tokens: MapThemeTokens;
  reducedMotion: boolean;
  offset?: ScreenPoint;
}

function PickupLayers({ tokens, reducedMotion, at, offset, searching }: PinProps & { at: GeoPoint; searching: boolean }) {
  const MapboxGL = getMapboxGL();
  const { disc, dot, rim } = tokens.pickup;
  const shape = useMemo(() => pointShape(at), [at]);
  const { transition, translate } = useAside(offset, reducedMotion);
  const aside = { circleTranslateTransition: transition, circleTranslate: translate };
  return (
    <MapboxGL.ShapeSource id="pickup" shape={shape}>
      {searching && !reducedMotion && <PickupRipple color={disc} />}
      <Room id="pickup" size={MAP_PICKUP_SIZE.disc} />
      <MapboxGL.CircleLayer
        id="pickup-disc"
        belowLayerID={FLOOR.pins}
        style={{
          ...aside,
          circleColor: disc,
          // Mapbox draws the stroke outside the radius.
          circleRadius: MAP_PICKUP_SIZE.disc / 2 - MAP_PICKUP_SIZE.rim,
          circleStrokeColor: rim,
          circleStrokeWidth: MAP_PICKUP_SIZE.rim,
        }}
      />
      <MapboxGL.CircleLayer
        id="pickup-dot"
        belowLayerID={FLOOR.pins}
        style={{ ...aside, circleColor: dot, circleRadius: MAP_PICKUP_SIZE.dot / 2 }}
      />
    </MapboxGL.ShapeSource>
  );
}

/**
 * The room a pin drawn with circles takes among the names and the vehicles around. Mapbox only keeps
 * symbols apart, so "La Habana" came out from both sides of the pickup. An icon of its size, too
 * faint to be seen under the disc, makes the rest step back.
 */
function Room({ id, size }: { id: string; size: number }) {
  const MapboxGL = getMapboxGL();
  const style = useMemo(() => ({
    iconImage: ROOM_IMAGE.name, iconSize: size / ROOM_IMAGE.width, iconOpacity: 0.01, iconAllowOverlap: true,
  }), [size]);
  return <MapboxGL.SymbolLayer id={`${id}-room`} sourceID={id} belowLayerID={FLOOR.pins} style={style} />;
}

const RIPPLE_MS = 2_200;

/** One ring every two seconds, drawn by Mapbox: two renders per ring, none while it grows. */
function PickupRipple({ color }: { color: string }) {
  const MapboxGL = getMapboxGL();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let next: ReturnType<typeof setTimeout> | null = null;
    // Back to the start in one step, and a moment later it grows again.
    const start = () => {
      setOpen(false);
      next = setTimeout(() => setOpen(true), 60);
    };
    start();
    const timer = setInterval(() => { if (AppState.currentState !== 'background') start(); }, RIPPLE_MS);
    return () => {
      clearInterval(timer);
      if (next) clearTimeout(next);
    };
  }, []);
  const transition = { duration: open ? RIPPLE_MS - 300 : 0, delay: 0 };
  return (
    <MapboxGL.CircleLayer
      id="pickup-ripple"
      sourceID="pickup"
      belowLayerID={FLOOR.nearby}
      style={{
        circleRadiusTransition: transition,
        circleOpacityTransition: transition,
        circleColor: color,
        circleRadius: open ? 54 : MAP_PICKUP_SIZE.disc / 2,
        circleOpacity: open ? 0 : 0.28,
      }}
    />
  );
}

function StopLayers({ tokens, reducedMotion, stop, offset }: PinProps & { stop: MapStop }) {
  const MapboxGL = getMapboxGL();
  const id = `stop-${stop.number}`;
  const shape = useMemo(() => pointShape(stop.point), [stop.point]);
  const { transition, translate } = useAside(offset, reducedMotion);
  return (
    <MapboxGL.ShapeSource id={id} shape={shape}>
      <Room id={id} size={2 * (STOP.radius + STOP.rim)} />
      <MapboxGL.CircleLayer
        id={`${id}-disc`}
        belowLayerID={FLOOR.pins}
        style={{
          circleTranslateTransition: transition,
          circleTranslate: translate,
          circleColor: stop.done ? tokens.self.fill : tokens.route.center,
          circleRadius: STOP.radius,
          circleStrokeColor: tokens.pickup.rim,
          circleStrokeWidth: STOP.rim,
        }}
      />
      <MapboxGL.SymbolLayer
        id={`${id}-number`}
        belowLayerID={FLOOR.pins}
        style={{
          textTranslateTransition: transition,
          textTranslate: translate,
          textField: String(stop.number),
          // A font of the style itself, so an offline pack has it.
          textFont: ['DIN Pro Medium', 'Arial Unicode MS Regular'],
          textSize: 15,
          // Black on the orange (6.3:1): white is 3.3:1 (TG-8, #1993).
          textColor: stop.done ? tokens.self.ring : colors.brand.black,
          textAllowOverlap: true,
          textIgnorePlacement: true,
        }}
      />
    </MapboxGL.ShapeSource>
  );
}

function DropoffLayer({ reducedMotion, at, offset }: PinProps & { at: GeoPoint }) {
  const MapboxGL = getMapboxGL();
  const shape = useMemo(() => pointShape(at), [at]);
  const { transition, translate } = useAside(offset, reducedMotion);
  return (
    <MapboxGL.ShapeSource id="dropoff" shape={shape}>
      <MapboxGL.SymbolLayer
        id="dropoff-pin"
        belowLayerID={FLOOR.pins}
        style={{
          iconTranslateTransition: transition,
          iconTranslate: translate,
          iconImage: DROPOFF_IMAGE,
          iconAnchor: 'bottom',
          iconAllowOverlap: true,
        }}
      />
    </MapboxGL.ShapeSource>
  );
}

// ── The same pins as views, for the finger ───────────────────

/**
 * `collapsable={false}`: an annotation draws one child, and React Native flattens a view that
 * only lays out its children. Then Android drew the dot without its disc.
 */
export function PickupPin({ tokens }: { tokens: MapThemeTokens }) {
  const { disc, rim, dot } = MAP_PICKUP_SIZE;
  return (
    <View
      collapsable={false}
      style={{
        width: disc, height: disc, borderRadius: disc / 2, borderWidth: rim, borderColor: tokens.pickup.rim,
        backgroundColor: tokens.pickup.disc, alignItems: 'center', justifyContent: 'center',
      }}
    >
      <View style={{ width: dot, height: dot, borderRadius: dot / 2, backgroundColor: tokens.pickup.dot }} />
    </View>
  );
}

/** Android draws an annotation once: `onReady` is when the image is there and it has to draw again. */
export function DropoffPin({ onReady, label }: { onReady?: () => void; label?: string }) {
  return (
    <View collapsable={false} style={DROP_SIZE}>
      <Image
        source={MAP_PIN_IMAGES[DROPOFF_IMAGE]}
        style={DROP_SIZE}
        fadeDuration={0}
        onLoad={onReady}
        accessibilityLabel={label}
      />
    </View>
  );
}

/** What the rider's own dot needs from `LocationPuck`. Neutral: orange is the ride, and blue is no colour of the brand. */
export function selfPuck(theme: MapThemeName) {
  return {
    topImage: `self-${theme}`,
    bearingImage: `self-${theme}-bearing`,
    // The soft halo is in the drawing. Mapbox's own pulse is blue, and it never stops.
    pulsing: { isEnabled: false },
  };
}
