import React, {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type Ref,
  type RefObject,
} from 'react';
import { Platform, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from '@tricigo/i18n';
import {
  createMapboxWebMap, mapboxOrnaments, mapLabelLocale, mapLogger, mapStyleFor, setWebMapOrnamentsInset, usablePosition,
  type MapOrnamentCovers, type MapThemeName,
} from '@tricigo/utils';
import type { NearbyVehicle, DemandHotspot, PopularLocation } from '@tricigo/types';
import { StopMarker } from '@tricigo/ui';
import { useMotionLevel } from '@tricigo/ui/motion';
import { useDrawableMapTheme } from '@/hooks/useDynamicOfflineMap';
import { useDriverRideStore } from '@/stores/ride.store';
import { usePhoneScheme } from '@/stores/theme.store';
import { measuredTripSheet, useTripSheetStore } from '@/stores/tripSheet.store';
import { FLOATING_HEADER_H, tripMapPadding, tripSheetHeight, tripSheetTopInset } from '@/utils/tripSheet';
import { loadNativeMapbox } from '@/lib/nativeMapbox';
import { MapRoundButton } from './MapRoundButton';
import { MAP_MARKER_IMAGES } from './mapMarkerImages';
import { DriverCamera, useCameraStop, type DriverCameraProps, type DriverCameraRef, type SeenView } from './map/DriverCamera';
import { MapCover, type MapStop } from './map/MapCover';
import { DROPOFF_IMAGE, DemandCount, PopularPlace, RiderMarker } from './map/MapMarkers';
import {
  BasePaint,
  Buildings,
  DemandZones,
  MapAnnotation,
  NearbyVehicles,
  OwnVehicle,
  RouteLine,
  TripPlaces,
} from './map/NativeLayers';
import { PAGE_MAP_PADDING, tripViewFor, type CameraPadding, type CameraStop } from './map/mapCamera';
import { DROPOFF_PIN, demandRadius, toPosition } from './map/mapLayers';
import { isDriven, measureRoute, routeKindFor } from './map/routeGeometry';
import { useMapLoad } from './map/useMapLoad';
import { useVehicleFrame, useVehicleTracker, type VehicleTracker } from './map/vehicleTracker';
import { drawDriverMap, viewOnWeb, webCamera, type DriverPicture } from './map/webMap';

/** What a page leaves on each side of its map (`px-4`, on the phone), until the map says how wide it is. */
const PAGE_MARGIN = 14;
/** A loaded style is usable even when slow or missing tiles prevent a full-render event. */
const COVER_MAX_MS = { trip: 5000, other: 1200 };

// Native map (iOS/Android)
const MapboxGL: any = loadNativeMapbox();

// Read when it is needed: Expo writes the value in its place when it builds.
const mapboxToken = () => process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '';

// Ensure Mapbox access token is set SYNCHRONOUSLY before any MapView
// is instantiated. This runs once per process (guarded by module-scoped
// flag). Release builds on Android race between _layout's setAccessToken
// and the first MapView mount — calling it here guarantees the token is
// in place before React returns the MapView element to the native bridge.
let _mapboxTokenApplied = Platform.OS === 'web';
function ensureMapboxToken(): boolean {
  if (_mapboxTokenApplied || !MapboxGL || !mapboxToken()) return _mapboxTokenApplied;
  try {
    MapboxGL.setAccessToken(mapboxToken());
    // BUG-216: removed setWellKnownTileServer call — deprecated in
    // @rnmapbox/maps newer versions. The tile server is auto-detected
    // from the access token (Mapbox tokens always use Mapbox tiles).
    if (typeof MapboxGL.setTelemetryEnabled === 'function') MapboxGL.setTelemetryEnabled(false);
    _mapboxTokenApplied = true;
  } catch {
    // The native side is not ready yet: useMapboxToken tries again.
  }
  return _mapboxTokenApplied;
}
ensureMapboxToken();

/** BUG-209: whether the token is in place. After 2.5 s the map is tried anyway. */
function useMapboxToken(): boolean {
  const [applied, setApplied] = useState(ensureMapboxToken);
  useEffect(() => {
    if (applied) return undefined;
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (ensureMapboxToken() || attempts >= 10) setApplied(true);
    }, 250);
    return () => clearInterval(timer);
  }, [applied]);
  return applied;
}

// Web map (browser) — conditional import
let mapboxgl: any = null;
let createPortal: ((children: ReactElement, container: Element) => ReactElement) | null = null;
if (Platform.OS === 'web') {
  try {
    mapboxgl = require('mapbox-gl');
    require('mapbox-gl/dist/mapbox-gl.css');
    createPortal = require('react-dom').createPortal;
  } catch {
    // Without it the preview says there is no map.
  }
}

interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface RideMapViewRef {
  /** Animate camera to a given coordinate */
  flyTo: (lat: number, lng: number, zoom?: number) => void;
  /** Re-center on driver location */
  recenterOnDriver: () => void;
}

interface RideMapViewProps {
  pickupLocation?: GeoPoint | null;
  dropoffLocation?: GeoPoint | null;
  driverLocation?: GeoPoint | null;
  /** Real-time rider location during pickup phase (from useRiderLocation hook) */
  riderLocation?: GeoPoint | null;
  routeCoordinates?: GeoPoint[] | null;
  /**
   * Stops the passenger added, in order. `routeCoordinates` already goes through them: see
   * useActiveTripMapData in DriverTripView.tsx.
   */
  waypointLocations?: GeoPoint[];
  /** Status per waypoint (same order as waypointLocations). */
  waypointStatuses?: Array<'pending' | 'current' | 'completed'>;
  height?: number;
  /**
   * The trip map: the screen its sheet is in, measured, without the tab bar. The map is as tall as the
   * window and goes under that bar. Without it, the same height.
   */
  screenHeight?: number | null;
  /** Called when user taps the recenter button */
  onRecenter?: () => void;
  /**
   * The home map: distance (px) from the bottom edge to what its sheet leaves free. The recenter
   * button floats there and, without `idleCameraPadding`, the camera counts it as covered.
   */
  recenterBottom?: number;
  /**
   * What covers the map on the screen now, measured: the Mapbox logo and the "i" go in what is left
   * free (placeMapOrnaments). Without it, up to `recenterBottom`. The trip measures its own sheet.
   */
  ornamentCovers?: MapOrnamentCovers;
  /**
   * TG-110 m2 B6: the edge the recenter button of the home sits on. The left one when the right
   * edge, at that height, holds the column of round buttons.
   */
  recenterSide?: 'left' | 'right';
  /**
   * What the header and the sheet of the home cover once the sheet is measured (TG-110). The
   * recenter button can sit on a tall sheet, so its place does not say it.
   */
  idleCameraPadding?: { paddingTop: number; paddingBottom: number };
  /** Vehicle type for the driver marker icon */
  vehicleType?: 'triciclo' | 'moto' | 'auto' | 'confort' | string;
  /** When true, camera follows driver position with heading rotation */
  followMode?: boolean;
  /** Heading in degrees for camera rotation (from GPS compass) */
  driverHeading?: number | null;
  /** Callback when user interacts with map (disables follow mode) */
  onUserInteraction?: () => void;
  /** The theme the map is drawn in, when it opens and when it changes: for what floats over it. */
  onTheme?: (theme: MapThemeName) => void;
  /** Step of the trip on the road. It decides what the route is for and how the camera looks. */
  rideStatus?: string | null;
  /** Other online drivers to render as peer markers (top-down vehicle icons). */
  nearbyDrivers?: NearbyVehicle[];
  /** Where passengers are asking for rides (top 8). */
  demandHotspots?: DemandHotspot[];
  /** Where rides usually start and end (last 90 days). Off by default; the home screen has a toggle. */
  popularLocations?: PopularLocation[];
}

const STEP_KEYS: Record<string, string> = {
  accepted: 'trip.step_accepted',
  driver_en_route: 'trip.step_en_route',
  arrived_at_pickup: 'trip.step_arrived',
  in_progress: 'trip.step_in_progress',
  arrived_at_destination: 'trip.step_at_destination',
};

/** A position by its numbers: every GPS fix is a new object, and a missing one is not a place. */
function usePlace(point: GeoPoint | null | undefined): GeoPoint | null {
  const latitude = point?.latitude;
  const longitude = point?.longitude;
  return useMemo(() => usablePosition(latitude, longitude), [latitude, longitude]);
}

/** What @rnmapbox/maps says of its camera. Without properties when the map is already gone. */
interface MapState {
  properties?: { center: [number, number]; zoom: number; heading: number; pitch: number };
}

/** A view on the map. `key` changes with what it shows: the phone takes its picture once. */
interface Mark {
  key: string;
  id: string;
  at: GeoPoint;
  view: ReactElement;
}

// ── Main component ──────────────────────────────────────────────────────────────
function RideMapViewInner(
  {
    pickupLocation,
    dropoffLocation,
    driverLocation,
    riderLocation,
    routeCoordinates,
    waypointLocations,
    waypointStatuses,
    height = 200,
    screenHeight,
    onRecenter,
    recenterBottom,
    ornamentCovers,
    recenterSide = 'right',
    idleCameraPadding,
    vehicleType,
    followMode = false,
    driverHeading = null,
    onUserInteraction,
    onTheme,
    nearbyDrivers,
    demandHotspots,
    popularLocations,
    rideStatus,
  }: RideMapViewProps,
  ref: Ref<RideMapViewRef>,
) {
  const { t, i18n } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  const { mapTheme: theme, onStyleLoaded } = useDrawableMapTheme(usePhoneScheme());
  useEffect(() => onTheme?.(theme), [onTheme, theme]);
  const still = useMotionLevel() === 'basic';

  // ── What is covered ──
  const activeTripId = useDriverRideStore((s) => s.activeTrip?.id);
  const done = useDriverRideStore((s) => s.activeTrip?.status === 'completed');
  // Of the sheet on the screen now: the summary of a trip takes the place of its sheet.
  const measuredSheetHeight = useTripSheetStore((s) => measuredTripSheet(s, activeTripId, done ? 'complete' : 'trip', { height, screenHeight }));
  const status = rideStatus && activeTripId ? rideStatus : null;
  const place = status ? 'trip' : recenterBottom != null ? 'home' : 'page';
  const { width: windowW } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const width = measuredWidth ?? (place === 'page' ? windowW - 2 * PAGE_MARGIN : windowW);
  const tripSizes = { windowH: height, topInset: tripSheetTopInset(insets.top), bottomInset: insets.bottom };
  const sheetHeight = measuredSheetHeight ?? tripSheetHeight(tripSizes, 1);
  const free: CameraPadding =
    place === 'trip'
      ? tripMapPadding(tripSizes, sheetHeight)
      : place === 'home'
        ? { paddingTop: insets.top + FLOATING_HEADER_H + 12, paddingRight: 24, paddingBottom: recenterBottom!, paddingLeft: 24, ...idleCameraPadding }
        : PAGE_MAP_PADDING;
  const ornaments: MapOrnamentCovers =
    place === 'trip'
      ? { mapHeight: height, top: tripSizes.topInset, bottom: sheetHeight }
      : place === 'home'
        ? ornamentCovers ?? { mapHeight: height, bottom: recenterBottom }
        : { mapHeight: height };
  const { paddingTop, paddingRight, paddingBottom, paddingLeft } = free;
  const padding = useMemo(
    () => ({ paddingTop, paddingRight, paddingBottom, paddingLeft }),
    [paddingTop, paddingRight, paddingBottom, paddingLeft],
  );

  // ── What there is to show ──
  const pickup = usePlace(pickupLocation);
  const dropoff = usePlace(dropoffLocation);
  const rider = usePlace(riderLocation);
  const location = usePlace(driverLocation);
  const kind = routeKindFor(rideStatus, routeCoordinates, pickup, dropoff);
  const route = useMemo(() => (kind ? measureRoute(routeCoordinates, kind) : null), [routeCoordinates, kind]);
  const { vehicle, glideMs, last: lastVehicle, tracker } = useVehicleTracker(location, driverHeading, route && isDriven(route.kind) ? route : null);
  const stops = useMemo(
    () => (waypointLocations ?? []).flatMap((stop, index): MapStop[] => {
      const at = usablePosition(stop?.latitude, stop?.longitude);
      return at ? [{ index: index + 1, status: waypointStatuses?.[index] ?? 'pending', at }] : [];
    }),
    [waypointLocations, waypointStatuses],
  );
  const points = useMemo(
    () => (place === 'home' ? [] : [...(route?.points ?? []), pickup, dropoff, ...stops.map((stop) => stop.at)]),
    [place, route, pickup, dropoff, stops],
  );

  const marks: Mark[] = [
    ...(popularLocations ?? []).map((popular) => ({
      key: `popular-${popular.id}-${popular.ride_count}-${theme}`,
      id: `popular-${popular.id}`,
      at: popular,
      view: <PopularPlace theme={theme} type={popular.type} count={popular.ride_count} />,
    })),
    ...(demandHotspots ?? []).filter((zone) => zone.live_rides_count > 0).map((zone) => ({
      key: `demand-${zone.id}-${zone.live_rides_count}-${demandRadius(zone)}-${theme}`,
      id: `demand-${zone.id}`,
      at: { latitude: zone.lat, longitude: zone.lng },
      view: <DemandCount theme={theme} count={zone.live_rides_count} radius={demandRadius(zone)} />,
    })),
    ...stops.map((stop) => ({
      key: `waypoint-${stop.index}-${stop.status}-${theme}`,
      id: `waypoint-${stop.index - 1}`,
      at: stop.at,
      view: <StopMarker index={stop.index} status={stop.status} size={36} mode={theme} />,
    })),
    ...(rider ? [{
      key: `rider-${theme}`,
      id: 'rider',
      at: rider,
      view: <RiderMarker theme={theme} accessibilityLabel={t('map.rider_location')} />,
    }] : []),
  ];

  // ── Whether the map is there ──
  const tokenApplied = useMapboxToken();
  const load = useMapLoad(theme, status ? COVER_MAX_MS.trip : COVER_MAX_MS.other, activeTripId);
  const unavailable = !(MapboxGL || mapboxgl) || !mapboxToken();
  const cover = unavailable ? 'unavailable' : load.cover;
  const styleLoaded = () => {
    load.onStyleLoaded();
    onStyleLoaded();
  };

  // ── Camera ──
  const camera = useRef<DriverCameraRef>(null);
  const cameraProps: DriverCameraProps = { status, follow: followMode, vehicle, glideMs, lastVehicle, padding, width, height, points };
  useImperativeHandle(ref, () => ({
    flyTo(lat, lng, zoom) {
      const target = usablePosition(lat, lng);
      if (target) camera.current?.goTo(target, zoom);
    },
    recenterOnDriver() {
      if (location) camera.current?.goTo(location);
    },
  }), [location]);
  useEffect(() => {
    if (!status) return;
    const { zoomLevel: zoom, pitch } = tripViewFor(status);
    mapLogger.cameraProfile({ rideStatus: status, zoom, pitch, bearing: 0, mode: 'easeTo', followMode, app: 'driver' });
  }, [status, followMode]);

  const mapKey = `${theme}-${load.attempt}`;
  // Where a finger leaves the map. Until one touches it, what a map says of its camera is how it opens.
  const seen = useRef<SeenView | null>(null);
  const touchedMap = useRef<string | null>(null);
  const onTouch = () => {
    touchedMap.current = mapKey;
    onUserInteraction?.();
  };
  const onMoved = useCallback((view: CameraStop) => {
    if (touchedMap.current !== mapKey || !seen.current) return;
    seen.current = { ...seen.current, view: { ...seen.current.view, ...view } };
  }, [mapKey]);
  const onCameraChanged = useCallback(({ properties }: MapState) => {
    if (!properties?.center) return;
    const { center: [longitude, latitude], zoom, heading, pitch } = properties;
    onMoved({ centerCoordinate: [longitude, latitude], zoomLevel: zoom, heading, pitch });
  }, [onMoved]);
  // It says it in every frame: only while the camera does not go with the vehicle.
  const following = status !== null && followMode && vehicle !== null;
  return (
    <View
      // In a page, the corners of the cards around it.
      style={{ height, borderRadius: place === 'page' ? 16 : 0, overflow: 'hidden', position: 'relative' }}
      onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width || null)}
      accessibilityLabel={t('a11y.ride_map', { ns: 'common' })}
      accessibilityRole="image"
    >
      {unavailable || !tokenApplied || !load.ready ? null : !MapboxGL ? (
        <WebMap
          key={mapKey}
          ref={camera}
          camera={cameraProps}
          seen={seen}
          tracker={tracker}
          picture={{ theme, route, pickup, dropoff, vehicleType, nearby: nearbyDrivers ?? [], demand: demandHotspots ?? [] }}
          marks={marks}
          ornaments={ornaments}
          onTouch={onTouch}
          onMoved={onMoved}
          onStyleLoaded={styleLoaded}
          onDrawn={load.onFullyDrawn}
        />
      ) : (
      <MapboxGL.MapView
        // Another theme is another map: what Mapbox stacks and paints does not survive a style.
        key={mapKey}
        style={{ flex: 1 }}
        // Android cuts the corners of a TextureView only.
        surfaceView={place !== 'page'}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        styleURL={mapStyleFor(theme)}
        localizeLabels={{ locale: mapLabelLocale(i18n.language) }}
        // The Mapbox logo and the attribution stay on the map, uncovered (Mapbox's terms).
        {...mapboxOrnaments(ornaments)}
        compassEnabled={false}
        scaleBarEnabled={false}
        onDidFinishLoadingStyle={styleLoaded}
        onDidFinishRenderingMapFully={load.onFullyDrawn}
        onMapLoadingError={load.onError}
        // BUG-291 v2: a finger on the map, not onRegionWillChange, which also fires with the
        // camera's own moves. On every touch: each one starts the parent's 8 s wait again.
        onTouchStart={onTouch}
        onCameraChanged={following ? undefined : onCameraChanged}
      >
        <DriverCamera ref={camera} seen={seen} {...cameraProps} />
        {/* From the bottom up. Every layer stays mounted: see NativeLayers. */}
        <BasePaint theme={theme} />
        <Buildings theme={theme} />
        <DemandZones zones={demandHotspots} theme={theme} />
        <RouteLine route={route} tracker={tracker} theme={theme} />
        <TripPlaces pickup={pickup} dropoff={dropoff} theme={theme} />
        <MapboxGL.Images images={MAP_MARKER_IMAGES} />
        <NearbyVehicles vehicles={nearbyDrivers} />
        <OwnVehicle tracker={tracker} type={vehicleType} theme={theme} still={still} />
        {marks.map(({ key, id, at, view }) => <MapAnnotation key={key} id={id} at={at}>{view}</MapAnnotation>)}
      </MapboxGL.MapView>
      )}
      {cover && (
        <MapCover
          theme={theme}
          state={cover}
          place={place}
          step={status ? t(STEP_KEYS[status] ?? 'trip.in_progress') : undefined}
          insets={padding}
          located={location !== null}
          picture={{
            route,
            drivenM: lastVehicle && lastVehicle.route === route ? lastVehicle.drivenM : 0,
            pickup,
            dropoff,
            stops,
            vehicle,
            vehicleType,
          }}
          onRetry={load.retry}
        />
      )}
      {!followMode && location && !cover && (
        <MapRoundButton
          {...(place === 'page' ? { top: insets.top + 12 } : { bottom: place === 'trip' ? sheetHeight + 12 : recenterBottom })}
          side={place === 'home' ? recenterSide : 'right'}
          theme={theme}
          onPress={() => onRecenter?.()}
          accessibilityRole="button"
          accessibilityLabel={t('map.recenter')}
        >
          {(ink) => <Ionicons name="navigate" size={20} color={ink} />}
        </MapRoundButton>
      )}
    </View>
  );
}

// ── Web ─────────────────────────────────────────────────────────────────────────

/** The marker images, at the size they have on the phone. */
async function addWebImages(map: any) {
  const { Asset } = require('expo-asset');
  const images = { ...MAP_MARKER_IMAGES, [DROPOFF_PIN.image]: DROPOFF_IMAGE };
  await Promise.all(Object.entries(images).map(async ([name, image]) => {
    const { uri, width } = Asset.fromModule(image);
    const loaded = await new Promise<{ width: number }>((resolve, reject) => {
      map.loadImage(uri, (error: Error | null, data: { width: number }) => (error ? reject(error) : resolve(data)));
    });
    if (!map.hasImage(name)) map.addImage(name, loaded, { pixelRatio: width ? loaded.width / width : 1 });
  }));
}

interface WebMapProps {
  camera: DriverCameraProps;
  seen: RefObject<SeenView | null>;
  tracker: VehicleTracker;
  picture: Omit<DriverPicture, 'vehicle' | 'drivenM'>;
  marks: Mark[];
  ornaments: MapOrnamentCovers;
  onTouch: () => void;
  onMoved: (view: CameraStop) => void;
  onStyleLoaded: () => void;
  onDrawn: () => void;
}

/** The preview of the app in a browser. */
const WebMap = forwardRef<DriverCameraRef, WebMapProps>(function WebMap(
  { camera, seen, tracker, picture, marks, ornaments, onTouch, onMoved, onStyleLoaded, onDrawn },
  ref,
) {
  const container = useRef<HTMLDivElement | null>(null);
  const [map, setMap] = useState<any>(null);
  const { opening, stop, goTo } = useCameraStop(camera, seen);
  const frame = useVehicleFrame(tracker);
  const said = useRef({ onTouch, onMoved, onStyleLoaded, onDrawn });
  said.current = { onTouch, onMoved, onStyleLoaded, onDrawn };

  useEffect(() => {
    if (!container.current) return undefined;
    mapboxgl.accessToken = mapboxToken();
    const { padding, ...view } = webCamera(opening);
    // With the Mapbox logo and the attribution on it (Mapbox's terms).
    const created = createMapboxWebMap<any>(mapboxgl, {
      container: container.current,
      style: mapStyleFor(picture.theme),
      ...view,
      interactive: true,
    }, 'bottom-left');
    if (padding) created.setPadding(padding);
    const touched = () => said.current.onTouch();
    created.on('mousedown', touched);
    created.on('touchstart', touched);
    created.on('wheel', touched);
    // `originalEvent`: a finger or the mouse, not an order of the app.
    created.on('moveend', (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) said.current.onMoved(viewOnWeb(created));
    });
    created.on('idle', () => said.current.onDrawn());
    created.on('style.load', () => {
      said.current.onStyleLoaded();
      setMap(created);
      void addWebImages(created).catch(() => undefined);
    });
    return () => {
      setMap(null);
      created.remove();
    };
    // One map for the life of the component: another theme is another component (mapKey).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (map) drawDriverMap(map, { ...picture, vehicle: frame, drivenM: picture.route ? tracker.drivenM(picture.route) : 0 });
  });
  useEffect(() => {
    if (map && stop) map.easeTo(webCamera(stop));
  }, [map, stop]);
  const { mapHeight, top, bottom } = ornaments;
  useEffect(() => {
    if (map) setWebMapOrnamentsInset(map, 'bottom-left', { mapHeight, top, bottom });
  }, [map, mapHeight, top, bottom]);
  useImperativeHandle(ref, () => ({
    goTo(target, zoomLevel) {
      const order = goTo(target, zoomLevel);
      if (order) map?.easeTo(webCamera(order));
    },
  }), [map, goTo]);

  return (
    <>
      <div ref={container} style={{ width: '100%', height: '100%' }} />
      {map && marks.map((mark) => <WebMark key={mark.key} map={map} mark={mark} />)}
    </>
  );
});

const WebMark = memo(function WebMark({ map, mark }: { map: any; mark: Mark }) {
  const [element] = useState(() => document.createElement('div'));
  const marker = useRef<any>(null);
  const [longitude, latitude] = toPosition(mark.at);
  useEffect(() => {
    marker.current = new mapboxgl.Marker({ element, anchor: 'center' }).setLngLat([longitude, latitude]).addTo(map);
    return () => marker.current?.remove();
  }, [map, element, longitude, latitude]);
  return createPortal?.(mark.view, element) ?? null;
});

export const RideMapView = forwardRef(RideMapViewInner);
