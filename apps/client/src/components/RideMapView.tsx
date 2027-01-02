// ============================================================
// TriciGo — the rider's map: booking, search, ride and ride detail
//
// This file puts the map together and says where the camera looks. What is on it lives in
// ./map: the style and its floors (mapStyle), the lines (RouteStrokes), the pins (mapPins),
// the vehicle of the ride (TripLayers) and the ones around (NearbyVehicles). The colours and
// sizes come from packages/utils/src/mapBrand.ts and from nowhere else (TG-8).
//
// Two cameras:
//   - booking and detail: the trip, fitted once and left to the rider;
//   - the search and the ride: useTripView. The pickup with the nearest vehicles, and then the
//     driver and where they are going. It moves only when something is about to leave the view.
// ============================================================

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, TouchableOpacity, useWindowDimensions, View, type LayoutChangeEvent, type ViewProps } from 'react-native';
import { PlainText as Text } from '@tricigo/ui/PlainText';
import { Ionicons } from '@expo/vector-icons';
import { colors, cubanDark } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { Motion, useMotionLevel } from '@tricigo/ui/motion';
import {
  coordsEqual, formatVehicleEtaMinutes, isNearScreenPoint, mapboxOrnaments, mapLabelLocale, mapLogger, poiNameFromFeature, triggerHaptic,
  triggerSelection, MAP_THEME, POI_LAYER_ID, POI_SOURCE_ID, type GeoPoint, type MapOrnamentCovers, type MapThemeName,
} from '@tricigo/utils';
import type { SearchingDriverPresence } from '@tricigo/types';
import { useThemeStore } from '@/stores/theme.store';
import { getMapFallbackCoordLngLat, getMapFallbackZoom } from '@/config/demo';
import { ensureMapboxToken, getMapboxGL, toLngLat as toCoord } from '@/lib/mapbox';
import { DROP_SIZE } from '@/lib/dropShape';
import { computeBounds } from '@/lib/mapBounds';
import { isFinitePoint } from '@/lib/mapGeometry';
import { square, type FrameItem } from '@/lib/tripCamera';
import { routePath } from '@/lib/vehicleTrack';
import { ahead, ridePhase, useTripView } from '@/hooks/useTripView';
import { DropoffPin, MAP_PIN_IMAGES, PickupPin, PinLayers, pinBodies, selfPuck, type MapStop } from './map/mapPins';
import { FLOOR, MapBase, MapFloors, MapVeil, useMapStyle } from './map/mapStyle';
import { NearbyVehicles, type NearbyVehicleMarker } from './map/NearbyVehicles';
import { TripLayers, vehicleLabelSize } from './map/TripLayers';
import { vehicleMarker } from './map/vehicleMarker';
import { MAP_MARKER_IMAGES } from './mapMarkerImages';
import { PlacesLayer } from './PlacesLayer';
import { SearchingDriverMarkers } from './SearchingDriverMarkers';
import { WebMapView } from './WebMapView';

// Token before any MapView mounts — see the note in lib/mapbox.ts.
ensureMapboxToken();

interface RideMapViewProps {
  pickupLocation?: GeoPoint | null;
  dropoffLocation?: GeoPoint | null;
  driverLocation?: GeoPoint | null;
  /** What the driver's phone says. 0 and null can mean it does not know: see vehicleTrack. */
  driverHeading?: number | null;
  routeCoordinates?: GeoPoint[] | null;
  /** The route goes far from both ends (TG-89: round the bay): frame it again when it arrives. */
  routeGoesAround?: boolean;
  waypointLocations?: GeoPoint[];
  /** Original stop numbers when completed stops are omitted. */
  waypointNumbers?: number[];
  /** Status per waypoint, in the order of waypointLocations. */
  waypointStatuses?: Array<'pending' | 'current' | 'completed'>;
  nearbyVehicles?: NearbyVehicleMarker[];
  /** Opacity for the driver marker (0-1). Under 1, the position is the one kept on the phone. */
  driverMarkerOpacity?: number;
  /** Drivers currently reviewing the ride request (searching phase) */
  searchingDrivers?: SearchingDriverPresence[];
  /** Highlight a specific driver (e.g. the one who accepted) */
  acceptedDriverId?: string | null;
  /** Whether the accept animation is playing: the camera goes to that driver. */
  isAcceptAnimating?: boolean;
  acceptedDriverLocation?: GeoPoint | null;
  /** Height of what is drawn over the map's bottom edge: the ride and "Recentrar" stay above it. */
  bottomOverlay?: number;
  /** What is drawn over the map's top right corner (SOS), from that corner: nothing of the ride goes under it. */
  cornerOverlay?: { top: number; right: number; width: number; height: number } | null;
  /** The driver's way to the pickup. */
  driverToPickupRoute?: GeoPoint[] | null;
  /** Driver marker type: a vehicle (triciclo, moto, auto, confort,
   *  mensajeria) or `moto_deportiva`, which draws the moto over an orange
   *  glow (TG-66; see `driverMarkerLook` in @tricigo/utils). */
  vehicleType?: string;
  height?: number;
  /** When true, map fills all available space via flex:1 instead of fixed height */
  fullscreen?: boolean;
  /**
   * BUG-282 — initial map center as [longitude, latitude]. Pass the user's
   * GPS (cached or live) so the map opens centered on the user, not the
   * Havana / demo-city fallback. Only consulted when there is no trip to fit.
   */
  initialUserCenter?: [number, number] | null;
  /**
   * The ride's status. From `accepted` to `arrived_at_destination` the camera
   * follows the ride (useTripView). `searching` ripples the pickup and frames it
   * with the nearest vehicles. Without it the map frames the trip and stays there.
   */
  rideStatus?: string | null;
  /** Long-press anywhere on the map. Receives [lng, lat]. */
  onLongPressMap?: (lng: number, lat: number) => void;
  /** Make the pickup marker draggable (long-press it, then move). Called with
   *  [lng, lat] when the finger lifts. Only the vehicle-selection map passes
   *  these; the review and active-ride maps keep their pins fixed. */
  onPickupDragEnd?: (lng: number, lat: number) => void;
  /** Same for the dropoff pin. */
  onDropoffDragEnd?: (lng: number, lat: number) => void;
  /** Minutes until the driver arrives, on a label next to the vehicle.
   *  Omit (or pass null) to draw none. */
  driverEtaMinutes?: number | null;
  /** False for who is not in the vehicle (they sent a package, or asked the ride
   *  for somebody else): their own dot stays on the map during the trip. */
  riderAboard?: boolean;
  /** How much of the drawn route is behind the driver, 0-1, according to the
   *  trip bar. On a road driven out and back it says which pass this is. */
  routeProgress?: number | null;
  /** Draw the places layer. Off while the rider is choosing nothing. */
  showPlaces?: boolean;
  /** A place on the map was chosen. Receives its name and [lng, lat]. */
  onPlacePress?: (name: string, lng: number, lat: number) => void;
  /** Draw 3D buildings. Opt-in — see useMapDetail. */
  show3dBuildings?: boolean;
  /**
   * TG-106: where the trip is fitted, for a map partly covered by other views
   * (bookingMapPadding). `{ top, bottom }`: the free band between them;
   * `'hold'`: no room now (keyboard), keep the last framing; omitted or null:
   * room for the pins and no more (DEFAULT_FIT_PADDING). A change under 8 pt is
   * ignored, so the camera does not move on every layout pass.
   */
  fitPadding?: { top: number; bottom: number } | 'hold' | null;
  /**
   * What covers the map on the screen now, measured: the Mapbox logo and the "i" go in what is
   * left free (placeMapOrnaments). Apart from `fitPadding`, which holds while a sheet moves.
   * Without it, `bottomOverlay`.
   */
  ornamentCovers?: MapOrnamentCovers | null;
}

/**
 * Room for the markers at the edges of the trip: the drop stands above its point, and a disc
 * is 20 around it. It was 60 on every side, and in the 150 points of a phone's search map that
 * left 30 for the whole trip.
 */
const DEFAULT_FIT_PADDING = { top: DROP_SIZE.height + 9, bottom: 30 } as const;
const SIDE_PADDING = 30;
/** On the booking, with cards at both sides of the band. */
const BOOKING_SIDE_PADDING = 60;
/** What takes up, in the frame of the search, a vehicle around and the face of a driver who looks at the ride. */
const NEARBY_BOX = square(16);
const FACE_BOX = square(26);
/** "Recentrar", and the least between it and SOS. */
const RECENTRE_SIZE = 44;
const CONTROL_GAP = 8;
/** A padding change smaller than this keeps the current one. */
const FIT_PADDING_STEP = 8;

/** TG-106: the padding the camera fits with, given the one asked and the one in use. */
export function nextFitPadding(
  asked: { top: number; bottom: number } | 'hold' | null | undefined,
  current: { top: number; bottom: number },
): { top: number; bottom: number } {
  if (asked === 'hold') return current;
  if (!asked) return DEFAULT_FIT_PADDING;
  return Math.abs(asked.top - current.top) >= FIT_PADDING_STEP || Math.abs(asked.bottom - current.bottom) >= FIT_PADDING_STEP
    ? { top: asked.top, bottom: asked.bottom }
    : current;
}

// Fallback center: Havana by default, but switchable via EXPO_PUBLIC_DEMO_CITY
// when the demo flag is on (see config/demo.ts + docs/DEMO_MODE.md).
/** Without a position: the whole island, never a city that may not be theirs (TG-33). */
const FALLBACK_CENTER: [number, number] = getMapFallbackCoordLngLat();

/** Auto re-engage delay (ms) after a user gesture pauses the follow. */
const FOLLOW_RESUME_DELAY_MS = 8000;

/** Touch box for picking a place, in dp — the platform minimum target. */
const PLACE_TAP_TOLERANCE_DP = 44;

/** A pinch asks for the pins to be spaced again every so much zoom, not on every frame. */
const ZOOM_STEP = 0.2;

/** Width of the smallest phone's map, for the instant before the map is laid out. */
const NARROWEST_MAP = 328;

const pointKey = (p: GeoPoint | null | undefined) => (isFinitePoint(p) ? `${p.latitude},${p.longitude}` : '');
const pathKey = (points: ReadonlyArray<GeoPoint> | null | undefined) =>
  (points ?? []).filter(isFinitePoint).map((c) => `${c.latitude.toFixed(5)},${c.longitude.toFixed(5)}`).join('|');

/**
 * The first value with this key. The ride is read again every few seconds and brings the same
 * points in new objects: without this every reading would draw the map again.
 */
function useSame<T>(value: T, key: string): T {
  const kept = useRef({ key, value });
  if (kept.current.key !== key) kept.current = { key, value };
  return kept.current.value;
}

/** Imperative handle for screens that need to move the camera themselves —
 *  today only the vehicle-selection map's "center on me" FAB. Everything
 *  else drives the camera declaratively through props. */
export interface RideMapViewHandle {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  /** How many times a finger landed on the map. */
  touches: () => number;
}

/** What the screens can move: the parts of the native Camera this file uses. */
interface MapCamera {
  setCamera: (stop: Record<string, unknown>) => void;
}

function RideMapViewInner({
  pickupLocation,
  dropoffLocation,
  driverLocation,
  driverHeading,
  routeCoordinates,
  routeGoesAround,
  waypointLocations,
  waypointNumbers,
  waypointStatuses,
  nearbyVehicles,
  driverMarkerOpacity = 1,
  searchingDrivers,
  acceptedDriverId,
  isAcceptAnimating,
  bottomOverlay = 0,
  cornerOverlay,
  acceptedDriverLocation,
  driverToPickupRoute,
  vehicleType,
  height = 200,
  fullscreen,
  initialUserCenter,
  rideStatus,
  onLongPressMap,
  onPickupDragEnd,
  onDropoffDragEnd,
  driverEtaMinutes,
  riderAboard = true,
  routeProgress,
  showPlaces = false,
  onPlacePress,
  show3dBuildings = false,
  fitPadding,
  ornamentCovers,
}: RideMapViewProps, ref: React.Ref<RideMapViewHandle>) {
  ensureMapboxToken();
  const MapboxGL = getMapboxGL();
  const { t, i18n } = useTranslation('rider');
  const map = useMapStyle();
  const { theme, tokens } = map;
  const reducedMotion = useReducedMotion(true);
  const still = useMotionLevel() === 'basic';

  const cameraRef = useRef<MapCamera | null>(null);
  // Native MapView ref — needed to query rendered features (places layer taps) at a screen point.
  const mapRef = useRef<any>(null);
  const touches = useRef(0);
  React.useImperativeHandle(ref, () => ({
    touches: () => touches.current,
    flyTo: (lng: number, lat: number, zoom = 16) => {
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      cameraRef.current?.setCamera({
        centerCoordinate: [lng, lat],
        zoomLevel: zoom,
        animationDuration: reducedMotion ? 0 : 600,
        animationMode: reducedMotion ? 'none' : 'flyTo',
      });
    },
  }), [reducedMotion]);

  // ── What is on the map ─────────────────────────────────────
  // Only finite points: one undefined coordinate made the native source fail (TG-82).
  const pickup = useSame(isFinitePoint(pickupLocation) ? pickupLocation : null, pointKey(pickupLocation));
  const dropoff = useSame(isFinitePoint(dropoffLocation) ? dropoffLocation : null, pointKey(dropoffLocation));
  const accepted = isAcceptAnimating && isFinitePoint(acceptedDriverLocation) ? acceptedDriverLocation : null;
  const acceptedAt = useSame(accepted, pointKey(accepted));
  const routeKey = useMemo(() => pathKey(routeCoordinates), [routeCoordinates]);
  const route = useSame(routeCoordinates, routeKey);
  const approachKey = useMemo(() => pathKey(driverToPickupRoute), [driverToPickupRoute]);
  const approachRoute = useSame(driverToPickupRoute, approachKey);
  const trip = useMemo(() => routePath(route), [route]);
  const approach = useMemo(() => routePath(approachRoute), [approachRoute]);

  const stopList: MapStop[] = (waypointLocations ?? [])
    .map((point, i) => ({ number: waypointNumbers?.[i] ?? i + 1, point, done: waypointStatuses?.[i] === 'completed' }))
    .filter((stop) => isFinitePoint(stop.point));
  const stops = useSame(stopList, stopList.map((s) => `${s.number}${s.done ? '!' : ':'}${pointKey(s.point)}`).join('|'));

  const phase = ridePhase(rideStatus);
  // The driver is with you: the pickup is behind, like the part of the line that is not drawn.
  const travelling = phase === 'trip' || phase === 'arrival';
  // Only the finger needs annotations. Everything else is a layer, under the vehicle.
  const pickupLayer = travelling || onPickupDragEnd ? null : pickup;
  const dropoffLayer = onDropoffDragEnd ? null : dropoff;
  const dragging = !!onPickupDragEnd || !!onDropoffDragEnd;
  const pins = useMemo(
    () => (dragging ? [] : pinBodies({ pickup: pickupLayer, stops, dropoff: dropoffLayer })),
    [dragging, pickupLayer, stops, dropoffLayer],
  );
  const done = useMemo(() => new Set(stops.filter((s) => s.done).map((s) => `stop-${s.number}`)), [stops]);

  const marker = useMemo(() => vehicleMarker(vehicleType, 'trip'), [vehicleType]);
  // The formatted text, not the number: Infinity is over zero and has nothing to say.
  const etaText = formatVehicleEtaMinutes(driverEtaMinutes);
  const labelSize = useMemo(() => (etaText ? vehicleLabelSize(etaText) : null), [etaText]);

  // ── Where the camera looks ─────────────────────────────────
  const { width: windowWidth } = useWindowDimensions();
  const [laidOut, setLaidOut] = useState<{ width: number; height: number } | null>(null);
  const width = laidOut?.width ?? (windowWidth > 32 ? windowWidth - 32 : NARROWEST_MAP);
  const tall = laidOut?.height ?? height;
  const size = useMemo(() => ({ width, height: tall }), [width, tall]);
  const cover = useMemo(() => ({
    bottom: bottomOverlay,
    corner: cornerOverlay
      ? { x: width - cornerOverlay.right - cornerOverlay.width, y: cornerOverlay.top, width: cornerOverlay.width, height: cornerOverlay.height }
      : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the object is new on every render of the screen
  }), [bottomOverlay, width, cornerOverlay?.top, cornerOverlay?.right, cornerOverlay?.width, cornerOverlay?.height]);

  const ornaments = ornamentCovers ?? { mapHeight: laidOut?.height, bottom: bottomOverlay };
  // Over a tall banner on a short phone, "Recentrar" reached SOS: then it goes beside it.
  const recentreBottom = 14 + bottomOverlay;
  const besideCorner = cornerOverlay != null
    && tall - recentreBottom - RECENTRE_SIZE < cornerOverlay.top + cornerOverlay.height + CONTROL_GAP;
  const recentreAt = { bottom: recentreBottom, right: besideCorner ? cornerOverlay.right + cornerOverlay.width + CONTROL_GAP : 14 };

  const [seenZoom, setSeenZoom] = useState<number | null>(null);
  const handleCameraChanged = useCallback((state: { properties?: { zoom?: number } }) => {
    const zoom = state?.properties?.zoom;
    if (!Number.isFinite(zoom)) return;
    setSeenZoom((last) => (last !== null && Math.abs(last - zoom!) < ZOOM_STEP ? last : zoom!));
  }, []);

  // A finger on the map pauses the follow for 8 s; "Recentrar" brings it back at once.
  const [paused, setPaused] = useState(false);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resume = useCallback(() => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = null;
    setPaused(false);
  }, []);
  const handleUserGesture = useCallback(() => {
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(resume, FOLLOW_RESUME_DELAY_MS);
    setPaused(true);
  }, [resume]);
  // Eduardo, 2026-12-23: while a driver is looked for, the streets of the pickup and who is on them.
  // Until somebody accepts: from then on the map stays with that driver.
  const lookingAround = rideStatus === 'searching' && !acceptedDriverId;
  const vehiclesAround = [
    ...(searchingDrivers ?? []).map((d) => ({ point: d.location, box: FACE_BOX })),
    ...(nearbyVehicles ?? []).map((v) => ({ point: { latitude: v.latitude, longitude: v.longitude }, box: NEARBY_BOX })),
  ].filter((item): item is FrameItem => isFinitePoint(item.point));
  const aroundPickup = useSame(vehiclesAround, vehiclesAround.map((v) => pointKey(v.point)).join('|'));
  const around = lookingAround ? aroundPickup : null;
  const following = phase !== null || lookingAround;
  const handleTouch = useCallback(() => {
    touches.current += 1;
    if (following) handleUserGesture();
  }, [following, handleUserGesture]);
  useEffect(() => {
    if (!following) resume();
  }, [following, resume]);
  useEffect(() => () => { if (resumeTimer.current) clearTimeout(resumeTimer.current); }, []);

  // The immutable identity of the ride: the live route changes all the time and does not move a fixed map (BUG-286).
  const rideKey = `${pointKey(pickup)}|${pointKey(dropoff)}`;
  const view = useTripView({
    phase, rideKey, driver: isFinitePoint(driverLocation) ? driverLocation : null, heading: driverHeading, cached: driverMarkerOpacity < 1, trip, approach, progress: routeProgress,
    pins, done, vehicleRadius: marker.radius, label: labelSize, size, cover, accepted: acceptedAt, around, seenZoom, paused,
    settled: map.ready, reducedMotion,
  });
  const { stop } = view;

  // Once the camera followed this ride it stays where it was when the follow ends (it is
  // over, or the driver who accepted is on screen): not on the whole trip.
  const followedRideKey = useRef('');
  useEffect(() => {
    if (stop) followedRideKey.current = rideKey;
  }, [stop, rideKey]);

  // TG-106: a fixed map frames the ride and its stops. Adding a stop frames it again.
  const stopsKey = stops.map((s) => pointKey(s.point)).join('|');
  const fitKey = `${rideKey}#${stopsKey}`;
  // The trip a dropped pin produced: the map is already where the finger left it.
  const droppedFitKey = useRef('');
  const bounds = useMemo(() => {
    // The line may still be the one of the trip before: its ends are in the box whatever it says.
    const ends = [pickup, dropoff].filter(isFinitePoint);
    return computeBounds([...ends, ...(trip?.points ?? []), ...stops.map((s) => s.point)].map(toCoord));
  }, [trip, pickup, dropoff, stops]);
  const fitPaddingRef = useRef<{ top: number; bottom: number }>(DEFAULT_FIT_PADDING);
  fitPaddingRef.current = nextFitPadding(fitPadding, fitPaddingRef.current);
  const { top: padTop, bottom: padBottom } = fitPaddingRef.current;
  const padSide = fitPadding ? BOOKING_SIDE_PADDING : SIDE_PADDING;
  const hasBounds = bounds !== null;
  // BUG-282: where the map opens with no trip to fit. The phone may find the rider some seconds later: the
  // map goes there while there is nothing on it and nobody touched it. Another camera mounts for that, and
  // with a trip on the map, or moved by the rider, it took them away from what they were looking at (TG-8).
  const userCenter = initialUserCenter && initialUserCenter.every(Number.isFinite) ? initialUserCenter : null;
  const openingRef = useRef(userCenter);
  if (userCenter && !hasBounds && touches.current === 0) openingRef.current = userCenter;
  const opening = openingRef.current;
  // TG-150: the box stays in the camera's props while the ride is the same. iOS builds the map after the
  // first render, and a box that was there for one render never framed the trip. Mapbox only moves when
  // the values change, so the rider can still pan. BUG-231: no zoom limits here, they would stay on the
  // rider's own pinch; computeBounds keeps a tiny box from going to building level.
  const fixedStop = useMemo(() => {
    if (!bounds || fitKey === droppedFitKey.current) return null;
    return {
      bounds: { ne: bounds.ne, sw: bounds.sw, paddingTop: padTop, paddingRight: padSide, paddingBottom: padBottom, paddingLeft: padSide },
      animationDuration: reducedMotion ? 0 : 500,
      animationMode: reducedMotion ? 'none' : 'easeTo',
    };
    // `reducedMotion` says how to move, not when. `bounds` also changes with every live route (BUG-286); only the ride and its stops count,
    // and the free band the booking gives it (TG-106).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitKey, hasBounds, padTop, padBottom, padSide, routeGoesAround]);

  const cameraStop = stop
    // A finger on the map pauses the follow; it does not send the camera anywhere.
    ? (paused ? {} : stop)
    : (rideKey !== followedRideKey.current && fixedStop) || {};

  useEffect(() => {
    if (!stop) return;
    mapLogger.cameraProfile({
      rideStatus: rideStatus ?? null, zoom: stop.zoomLevel, pitch: stop.pitch, bearing: stop.heading,
      mode: stop.animationMode === 'none' ? undefined : stop.animationMode, followMode: !paused, app: 'client',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one line per camera move
  }, [stop]);

  // ── Fingers ────────────────────────────────────────────────
  // `draggingRef` keeps a long-press that started a drag from also opening the pin picker;
  // `lastDragCoordRef` tells the bounce below that a dropoff change came from the finger.
  const draggingRef = useRef(false);
  const lastDragCoordRef = useRef<GeoPoint | null>(null);

  // A marker was dropped. The camera fits the trip again whenever it changes, so record the key the
  // parent's update will produce BEFORE it lands — otherwise every drag ends with the map jumping
  // away from the finger.
  const handleMarkerDragEnd = (target: 'pickup' | 'dropoff', payload: unknown) => {
    draggingRef.current = false;
    const coords = (payload as { geometry?: { coordinates?: unknown } } | null)?.geometry?.coordinates;
    if (!Array.isArray(coords)) return;
    const [lng, lat] = coords as [number, number];
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const dropped = { latitude: lat, longitude: lng };
    droppedFitKey.current = `${pointKey(target === 'pickup' ? dropped : pickup)}|${pointKey(target === 'pickup' ? dropoff : dropped)}#${stopsKey}`;
    if (target === 'dropoff') lastDragCoordRef.current = dropped;
    void triggerHaptic('light');
    (target === 'pickup' ? onPickupDragEnd : onDropoffDragEnd)?.(lng, lat);
  };

  const handleLongPress = async (feature: any) => {
    if (draggingRef.current) return;
    const coords = feature?.geometry?.coordinates;
    if (!Array.isArray(coords)) return;
    const [lng, lat] = coords;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    // A long-press ON a draggable marker is the start of a drag, not a request to pick a new point
    // there. Compared in screen space so the tolerance is a thumb, whatever the zoom.
    if (dragging) {
      const sx = feature?.properties?.screenPointX;
      const sy = feature?.properties?.screenPointY;
      if (Number.isFinite(sx) && Number.isFinite(sy)) {
        try {
          const points = await Promise.all([pickup, dropoff].filter(isFinitePoint).map(async (c) => {
            const p = await mapRef.current?.getPointInView([c.longitude, c.latitude]);
            return Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])
              ? { x: p[0] as number, y: p[1] as number }
              : null;
          }));
          if (draggingRef.current || isNearScreenPoint({ x: sx, y: sy }, points)) return;
        } catch {
          // A failed projection must not swallow the gesture.
        }
      }
    }
    void triggerHaptic('medium');
    onLongPressMap?.(lng, lat);
  };

  const handlePress = async (feature: any) => {
    const x = feature?.properties?.screenPointX;
    const y = feature?.properties?.screenPointY;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    try {
      // Query a finger-sized box, not the exact pixel. A place icon is about 20 dp tall; asking for the
      // single point under the touch means most honest taps land beside it and silently do nothing,
      // which reads as a broken map.
      const half = PLACE_TAP_TOLERANCE_DP / 2;
      const hits = await mapRef.current?.queryRenderedFeaturesInRect([y - half, x - half, y + half, x + half], undefined, [POI_LAYER_ID]);
      const hit = hits?.features?.[0];
      const name = poiNameFromFeature(hit);
      const coords = (hit?.geometry as { coordinates?: number[] } | undefined)?.coordinates;
      // An unnamed place is not a destination anyone can confirm.
      if (!name || !Array.isArray(coords)) return;
      const [lng, lat] = coords;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
      void triggerSelection();
      onPlacePress?.(name, lng as number, lat as number);
    } catch {
      // A failed query just means no place was chosen.
    }
  };

  const vehicleAt = view.track?.position;
  const handleVehiclePress = useCallback(() => {
    if (!vehicleAt) return;
    void triggerSelection();
    cameraRef.current?.setCamera({
      centerCoordinate: [vehicleAt.longitude, vehicleAt.latitude],
      zoomLevel: 16.5,
      animationDuration: reducedMotion ? 0 : 600,
      animationMode: reducedMotion ? 'none' : 'easeTo',
    });
  }, [vehicleAt, reducedMotion]);

  const label = useMemo(
    () => (etaText ? { text: etaText, accessibilityLabel: t('map.driver_eta', { eta: etaText }), side: view.side } : null),
    [etaText, view.side, t],
  );

  const frame: ViewProps = {
    style: fullscreen ? { flex: 1 } : { height, alignSelf: 'stretch', borderRadius: 12, overflow: 'hidden' },
    accessibilityLabel: t('map.ride_map'),
    onLayout: (e: LayoutChangeEvent) => {
      const { width: w, height: h } = e.nativeEvent.layout;
      setLaidOut((last) => (last && last.width === w && last.height === h ? last : { width: w, height: h }));
    },
  };

  if (!MapboxGL) {
    if (Platform.OS !== 'web') return <MapUnavailable height={height} />;
    // [lat, lng], the order the routes come in from fetchRoute.
    const pairs = (points: readonly GeoPoint[]) => points.map((c) => [c.latitude, c.longitude] as [number, number]);
    const { track } = view;
    return (
      // The app's build for the web. What is on the map, and where it looks, is the same as on the phone.
      <View {...frame} role="region">
        <WebMapView
          pickup={travelling ? null : pickup}
          dropoff={dropoff}
          stops={stops.map(({ point, number, done: isDone }) => ({ ...point, number, done: isDone }))}
          routeCoords={trip ? pairs(travelling ? ahead(trip, track) : trip.points) : undefined}
          driverRoute={approach && !travelling ? pairs(ahead(approach, track)) : null}
          travelling={travelling}
          vehicles={[
            ...(nearbyVehicles ?? []).map((v) => ({
              latitude: v.latitude, longitude: v.longitude, heading: v.heading ?? null, marker: vehicleMarker(v.vehicle_type || 'auto', 'nearby'),
            })),
            ...(track ? [{ ...track.position, heading: track.heading, marker, opacity: driverMarkerOpacity }] : []),
          ]}
          camera={paused ? null : stop}
          onGesture={handleTouch}
          topCover={ornaments.top ?? 0}
          style={{ flex: 1 }}
        />
        {following && paused && <Recentre onPress={resume} {...recentreAt} theme={theme} ink={tokens.base.labelStrong} />}
      </View>
    );
  }

  // Half the height of the earth at this latitude in points: how much one point of the screen is.
  const metresPerPoint = (40_075_016.7 * Math.cos(((vehicleAt?.latitude ?? FALLBACK_CENTER[1]) * Math.PI) / 180)) / (512 * 2 ** view.zoom);

  return (
    <View {...frame}>
      <MapboxGL.MapView
        // "Reintentar" builds the map again.
        key={`map-${map.attempt}`}
        ref={mapRef}
        style={{ flex: 1 }}
        styleURL={map.styleURL}
        localizeLabels={{ locale: mapLabelLocale(i18n.language) }}
        // The Mapbox logo and the attribution stay on the map, uncovered (Mapbox's terms).
        {...mapboxOrnaments(ornaments)}
        compassEnabled={false}
        scaleBarEnabled={false}
        zoomEnabled={true}
        scrollEnabled={true}
        pitchEnabled={true}
        rotateEnabled={true}
        // Any touch pauses the follow, so the camera does not fight the finger.
        onTouchStart={handleTouch}
        onDidFinishLoadingStyle={map.onLoaded}
        // Only to space the pins. Without the prop the native side sends nothing.
        onCameraChanged={pins.length > 0 ? handleCameraChanged : undefined}
        onLongPress={onLongPressMap ? handleLongPress : undefined}
        onPress={showPlaces && onPlacePress ? handlePress : undefined}
      >
        {/* `defaultSettings` only applies on first mount. The user's cached position is read
            asynchronously, so the first render has none: when it resolves the key changes and the
            camera mounts again there (`opening`). */}
        <MapboxGL.Camera
          ref={cameraRef}
          key={`cam-${opening ? opening.map((n) => n.toFixed(4)).join(',') : 'fallback'}`}
          defaultSettings={{
            centerCoordinate: opening ?? (pickup ? toCoord(pickup) : FALLBACK_CENTER),
            zoomLevel: opening || pickup ? 14 : getMapFallbackZoom(windowWidth),
          }}
          {...cameraStop}
        />

        {/* Once at the root: a layer that names an image that is not here yet draws nothing. */}
        <MapboxGL.Images images={MAP_IMAGES} />

        {/* Nothing joins the map before its style is loaded (useMapStyle). */}
        {map.ready && (
          <>
            <MapBase theme={theme} places={showPlaces} />
            <MapFloors />
            {/* Places, drawn from the data already inside the downloaded tiles. */}
            {showPlaces && <PlacesLayer theme={theme} />}
            {show3dBuildings && (
              <MapboxGL.FillExtrusionLayer
                id="tricigo-buildings"
                sourceID={POI_SOURCE_ID}
                sourceLayerID="building"
                belowLayerID={FLOOR.ground}
                minZoomLevel={15}
                filter={['==', ['get', 'extrude'], 'true'] as never}
                style={{
                  fillExtrusionColor: tokens.base.building,
                  fillExtrusionHeight: ['get', 'height'],
                  fillExtrusionBase: ['get', 'min_height'],
                  // Not data-driven for this property — a single value only.
                  fillExtrusionOpacity: 0.6,
                }}
              />
            )}
            {/* The rider on their own map. Draws nothing when location permission is denied. Inside the
                vehicle the vehicle is where they are: two GPS never agree, and the dot danced over it. */}
            {!(travelling && riderAboard) && <MapboxGL.LocationPuck visible puckBearing="heading" puckBearingEnabled {...selfPuck(theme)} />}
            <TripLayers
              tokens={tokens}
              track={view.track}
              marker={marker}
              opacity={driverMarkerOpacity}
              trip={trip}
              approach={travelling ? null : approach}
              travelling={travelling}
              metresPerPoint={metresPerPoint}
              label={label}
              onPressVehicle={handleVehiclePress}
            />
            {nearbyVehicles && nearbyVehicles.length > 0 && (
              <NearbyVehicles vehicles={nearbyVehicles} from={pickup} tokens={tokens} />
            )}
            <PinLayers
              tokens={tokens}
              pickup={pickupLayer}
              stops={stops}
              dropoff={dropoffLayer}
              offsets={view.offsets}
              searching={rideStatus === 'searching'}
            />
            {searchingDrivers && searchingDrivers.length > 0 && (
              <SearchingDriverMarkers
                drivers={searchingDrivers}
                acceptedDriverId={acceptedDriverId ?? null}
                markerType={vehicleType}
                theme={theme}
              />
            )}
            {/* Last: Mapbox puts the annotations on top of the layers that are there when the first one arrives. */}
            {onPickupDragEnd && pickup && (
              <MapboxGL.PointAnnotation
                id="pickup"
                coordinate={toCoord(pickup)}
                draggable
                onDragStart={() => { draggingRef.current = true; }}
                onDragEnd={(p: unknown) => handleMarkerDragEnd('pickup', p)}
              >
                <PickupPin tokens={tokens} />
              </MapboxGL.PointAnnotation>
            )}
            {onDropoffDragEnd && dropoff && (
              <DraggableDropoff
                at={dropoff}
                label={t('map.dropoff_marker')}
                fromFinger={coordsEqual(lastDragCoordRef.current, dropoff)}
                still={still}
                onDragStart={() => { draggingRef.current = true; }}
                onDragEnd={(p) => handleMarkerDragEnd('dropoff', p)}
              />
            )}
          </>
        )}
      </MapboxGL.MapView>

      <MapVeil key={`veil-${map.load}`} map={map} />

      {/* Only while the rider paused the follow (after touching the map during the search or a ride). */}
      {following && paused && <Recentre onPress={resume} {...recentreAt} theme={theme} ink={tokens.base.labelStrong} />}
    </View>
  );
}

function Recentre({ onPress, right, bottom, theme, ink }: { onPress: () => void; right: number; bottom: number; theme: MapThemeName; ink: string }) {
  const { t } = useTranslation('rider');
  return (
    <TouchableOpacity
      onPress={onPress}
      accessibilityLabel={t('home.recenter_fab', { defaultValue: 'Recentrar mapa' })}
      accessibilityRole="button"
      activeOpacity={0.85}
      style={{
        position: 'absolute',
        right,
        bottom,
        width: RECENTRE_SIZE,
        height: RECENTRE_SIZE,
        borderRadius: 22,
        backgroundColor: theme === 'dark' ? cubanDark.bg.elev1 : colors.brand.white,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOpacity: 0.18,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 3 },
        elevation: 4,
      }}
    >
      <Ionicons name="navigate" size={20} color={ink} />
    </TouchableOpacity>
  );
}

const MAP_IMAGES = { ...MAP_MARKER_IMAGES, ...MAP_PIN_IMAGES };

/** No map in this build, or no token for it. */
function MapUnavailable({ height }: { height: number }) {
  const { t } = useTranslation('rider');
  const { base } = MAP_THEME[useThemeStore((s) => s.resolvedScheme) === 'dark' ? 'dark' : 'light'];
  return (
    <View
      style={{
        height, alignSelf: 'stretch', borderRadius: 12, padding: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: base.land,
      }}
    >
      <Text style={{ color: base.label, fontSize: 14, textAlign: 'center' }} accessibilityRole="alert">{t('map.unavailable')}</Text>
    </View>
  );
}

const BOUNCE_MS = 600;

/**
 * The destination of the booking. It bounces in when it comes from a search or a tap, and then the
 * finger can move it. Two views, because an annotation, the only one with a drag, is a picture on
 * Android and cannot bounce (BUG-307).
 */
function DraggableDropoff({ at, label, fromFinger, still, onDragStart, onDragEnd }: {
  at: GeoPoint;
  label: string;
  /** The finger left it there: it does not bounce. */
  fromFinger: boolean;
  still: boolean;
  onDragStart: () => void;
  onDragEnd: (payload: unknown) => void;
}) {
  const MapboxGL = getMapboxGL();
  const scale = useRef(new Animated.Value(1)).current;
  const annotation = useRef<{ refresh?: () => void } | null>(null);
  const bounces = !fromFinger && !still;
  const [landed, setLanded] = useState(!bounces);

  useEffect(() => {
    if (!bounces) {
      setLanded(true);
      return;
    }
    setLanded(false);
    scale.setValue(0.3);
    const spring = Motion.spring(scale, { toValue: 1, tension: 80, friction: 6, useNativeDriver: true });
    spring.start();
    const timer = setTimeout(() => setLanded(true), BOUNCE_MS);
    return () => {
      spring.stop();
      clearTimeout(timer);
    };
    // A new place, not a new render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at.latitude, at.longitude, scale]);

  if (!landed) {
    return (
      <MapboxGL.MarkerView id="dropoff" key={pointKey(at)} coordinate={toCoord(at)} anchor={{ x: 0.5, y: 1 }}>
        <Animated.View style={{ transform: [{ scale }] }}>
          <DropoffPin label={label} />
        </Animated.View>
      </MapboxGL.MarkerView>
    );
  }
  return (
    <MapboxGL.PointAnnotation
      ref={annotation}
      id="dropoff-draggable"
      coordinate={toCoord(at)}
      anchor={{ x: 0.5, y: 1 }}
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      {/* Android draws the annotation once: again when the image is there. */}
      <DropoffPin label={label} onReady={() => annotation.current?.refresh?.()} />
    </MapboxGL.PointAnnotation>
  );
}

export const RideMapView = React.memo(React.forwardRef(RideMapViewInner));
