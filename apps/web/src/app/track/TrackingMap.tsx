'use client';

// The map of a ride (TG-8): /track/[id], the shared link and the detail of an
// ended ride. In the colours of the brand and in the theme of the page. What is
// already driven is not drawn, the vehicle follows its street and never covers
// a pin, and the camera shows what matters now in the part nothing covers.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {
  driverMarkerLook,
  haversineDistance,
  MAP_ROUTE,
  usablePosition,
  type GeoPoint,
  type MapThemeName,
  type RouteStroke,
} from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { MapStatus } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { MapUnavailable } from '@/components/MapUnavailable';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { addDriverGlow, removeDriverGlow, setDriverGlowPosition } from '@/lib/driverMarkerGlow';
import { dropoffMarker, pickupMarker, stopMarker } from '@/lib/map/markers';
import { showNearbyVehicles, NEARBY_SOURCE, type NearbyVehicleOnMap } from '@/lib/map/nearbyVehicles';
import { joinedTo, NEAR_ROUTE_M, pathAhead, placeOnPath, type RoutePath } from '@/lib/map/path';
import { rideInWords, type RideInWords } from '@/lib/map/rideText';
import { addRoute, paintRoute, routeData } from '@/lib/map/route';
import { useDriverRoute, usePlannedRoute } from '@/lib/map/useRideRoutes';
import { useRideCamera, type RideView } from '@/lib/map/useRideCamera';
import { useWebMap } from '@/lib/map/useWebMap';
import { createVehicleMarker, dropoffPin, pickupPin, stopPin, type VehicleFrame, type VehicleMarker } from '@/lib/map/vehicleMarker';
import '@/lib/map/map.css';

mapboxgl.accessToken = MAPBOX_TOKEN;

export interface TrackingMapProps {
  pickupLat: number;
  pickupLng: number;
  dropoffLat: number;
  dropoffLng: number;
  driverLat?: number;
  driverLng?: number;
  driverHeading?: number;
  /** Driver marker type: a vehicle type, or `moto_deportiva` for the moto
   *  over the orange glow (TG-66; `rideDriverMarkerType` in @tricigo/utils). */
  vehicleType?: string;
  /** The ride's service: some vehicles may not use all of the car's route (TG-89). */
  service?: string | null;
  nearbyVehicles?: NearbyVehicleOnMap[];
  /** Intermediate stops in visit order (pickup → waypoints → dropoff). One with
   *  `departed_at` is behind the driver: neither drawn nor part of the route. */
  waypoints?: Array<{ latitude: number; longitude: number; sort_order?: number; arrived_at?: string | null; departed_at?: string | null }>;
  /** From 'in_progress' on, the route is asked for from the driver's position,
   *  and again when they take another street (BUG-279). */
  rideStatus?: string | null;
  /**
   * The line the driver really drove (an ended ride's GPS trail, already cut and
   * framed by buildRideDetailRoute). With two points or more it is drawn instead
   * of the planned route; without, the map asks for the planned route.
   */
  trail?: ReadonlyArray<{ latitude: number; longitude: number }> | null;
  /** Minutes the page already shows, so the map does not say others. */
  etaMinutes?: number | null;
  /** A box in a page that scrolls (a past ride), not the screen itself (a live one). */
  inPage?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const ROUTE_SOURCE = 'route';
const APPROACH_SOURCE = 'approach-route';
/** The vehicle moves 60 times a second; the line behind it is redrawn 7. */
const REDRAW_MS = 150;
/** A screen reader hears the distance no more often than this. */
const SAY_AGAIN_MS = 20_000;
/** At this distance the driver is there and the way to the pickup is not drawn. */
const AT_PICKUP_M = 40;
const AT_DROPOFF_M = 50;

type Phase = 'plan' | 'approach' | 'arrived' | 'trip' | 'trail';

function phaseOf(status: string | null | undefined, hasDriver: boolean, hasTrail: boolean): Phase {
  if (hasTrail) return 'trail';
  // Without a position there is nothing to follow: the whole trip is shown.
  if (!hasDriver) return 'plan';
  if (status === 'in_progress' || status === 'arrived_at_destination') return 'trip';
  if (status === 'arrived_at_pickup') return 'arrived';
  return status === 'accepted' || status === 'driver_en_route' ? 'approach' : 'plan';
}

/** What is left of a route from the vehicle on, joined to it while it is near. */
function restOf(path: RoutePath, { point, alongM }: VehicleFrame): GeoPoint[] {
  if (alongM != null) return pathAhead(path, alongM);
  const nearest = placeOnPath(path, point);
  const rest = pathAhead(path, nearest.alongM);
  return nearest.offM <= NEAR_ROUTE_M ? joinedTo(point, rest, null) : rest;
}

/** The text a screen reader hears: at once in a new scene, and little by little inside one. */
function useSaid(text: string | null, scene: string): string | null {
  const [said, setSaid] = useState({ text, scene, at: 0 });
  useEffect(() => {
    if (said.text === text) return;
    const say = () => setSaid({ text, scene, at: Date.now() });
    const wait = said.scene === scene ? said.at + SAY_AGAIN_MS - Date.now() : 0;
    if (wait <= 0) {
      say();
      return;
    }
    const timer = setTimeout(say, wait);
    return () => clearTimeout(timer);
  }, [said, text, scene]);
  return said.text;
}

export default function TrackingMap({
  pickupLat,
  pickupLng,
  dropoffLat,
  dropoffLng,
  driverLat,
  driverLng,
  driverHeading,
  vehicleType,
  service,
  nearbyVehicles,
  waypoints,
  rideStatus,
  trail,
  etaMinutes,
  inPage = false,
  className,
  style: styleProp,
}: TrackingMapProps) {
  const { t } = useTranslation('web');
  const wordsId = useId();
  const frameRef = useRef<HTMLDivElement>(null);
  const vehicleRef = useRef<VehicleMarker | null>(null);

  // A ride without its points yet (0) is not a place: Mapbox crashes with NaN.
  const pickup = useMemo(() => (pickupLat && pickupLng ? usablePosition(pickupLat, pickupLng) : null), [pickupLat, pickupLng]);
  const dropoff = useMemo(() => (dropoffLat && dropoffLng ? usablePosition(dropoffLat, dropoffLng) : null), [dropoffLat, dropoffLng]);
  const driver = useMemo(() => usablePosition(driverLat, driverLng), [driverLat, driverLng]);

  // The page builds these lists on every render: they are the same while their text is.
  const waypointsKey = waypoints?.map((w) => `${w.latitude},${w.longitude},${w.sort_order ?? 0}`).join('|') ?? '';
  const departedKey = waypoints?.map((w) => (w.departed_at ? 1 : 0)).join('') ?? '';
  const stops = useMemo(
    () => (waypoints ?? [])
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
      .flatMap((w, i) => {
        const point = usablePosition(w.latitude, w.longitude);
        return point ? [{ point, number: i + 1, departed: !!w.departed_at }] : [];
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [waypointsKey, departedKey],
  );
  const trailKey = trail?.map((p) => `${p.latitude},${p.longitude}`).join('|') ?? '';
  const driven = useMemo(
    () => (trail ?? []).flatMap((p) => usablePosition(p.latitude, p.longitude) ?? []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trailKey],
  );

  const phase = phaseOf(rideStatus, !!driver, driven.length >= 2);
  const pending = useMemo(() => (phase === 'trip' ? stops.filter((s) => !s.departed) : stops), [phase, stops]);
  const stroke: RouteStroke = phase === 'trip' || phase === 'trail' ? MAP_ROUTE.active : MAP_ROUTE.preview;
  const strokeRef = useRef(stroke);
  strokeRef.current = stroke;

  const paint = useCallback((map: mapboxgl.Map, theme: MapThemeName) => {
    paintRoute(map, ROUTE_SOURCE, strokeRef.current, theme);
    paintRoute(map, APPROACH_SOURCE, MAP_ROUTE.approach, theme);
  }, []);
  const themeRef = useRef<MapThemeName>('light');

  const { containerRef, created, map, styleVersion, state, unavailable, retry, setSourceData, isChanging } = useWebMap({
    name: t('rider:map.ride_map', { defaultValue: 'Mapa del viaje' }),
    enabled: !!pickup && !!dropoff,
    sharesScroll: inPage,
    camera: () => ({ center: [pickup!.longitude, pickup!.latitude], zoom: 13 }),
    // The glow is not one of ownSources: those come back on top of the style,
    // and it goes under the street names. Its own effect adds it again.
    ownSources: [ROUTE_SOURCE, APPROACH_SOURCE, NEARBY_SOURCE],
    onOpen: (next, theme) => {
      themeRef.current = theme;
      lines.current = {};
      addRoute(next, ROUTE_SOURCE, strokeRef.current, theme);
      addRoute(next, APPROACH_SOURCE, MAP_ROUTE.approach, theme);
    },
    onTheme: (next, theme) => {
      themeRef.current = theme;
      paint(next, theme);
    },
  });

  /* ── The routes ── */
  const planPoints = useMemo(
    () => (pickup && dropoff ? [pickup, ...stops.map((s) => s.point), dropoff] : []),
    [pickup, dropoff, stops],
  );
  const plan = usePlannedRoute(planPoints, created && phase !== 'trail' && phase !== 'trip', service);
  const via = useMemo(() => pending.map((s) => s.point), [pending]);
  const toPickup = useDriverRoute({
    active: created && !!pickup && phase === 'approach',
    driver,
    via: NO_STOPS,
    to: pickup ?? NOWHERE,
    wayKey: `${pickupLat},${pickupLng}`,
    arrivedM: AT_PICKUP_M,
    service,
  });
  const toDropoff = useDriverRoute({
    active: created && !!dropoff && phase === 'trip',
    driver,
    via,
    to: dropoff ?? NOWHERE,
    wayKey: `${dropoffLat},${dropoffLng}|${waypointsKey}`,
    arrivedM: AT_DROPOFF_M,
    service,
  });
  // Until the way from the driver comes, the planned one does: it is nearly always the same.
  const following = phase === 'approach' ? toPickup : phase === 'trip' ? toDropoff ?? plan : null;
  const atPickup = phase === 'arrived' || (phase === 'approach' && !!driver && haversineDistance(driver, pickup!) < AT_PICKUP_M);

  const lines = useRef<Record<string, readonly GeoPoint[]>>({});
  const setLine = (source: string, points: readonly GeoPoint[]) => {
    const before = lines.current[source] ?? NO_STOPS;
    if (before === points || (before.length < 2 && points.length < 2)) return;
    lines.current[source] = points;
    setSourceData(source, routeData(points));
  };
  const draw = useRef<(frame: VehicleFrame | null) => void>(() => undefined);
  draw.current = (frame) => {
    const rest = following && frame
      ? following.straight ? [frame.point, ...(phase === 'trip' ? [...via, dropoff!] : [pickup!])] : restOf(following.path, frame)
      : following?.path.points ?? NO_STOPS;
    // From the pickup to the driver, so its dashes stay where they are while it shrinks.
    setLine(APPROACH_SOURCE, phase === 'approach' && !atPickup ? [...rest].reverse() : NO_STOPS);
    setLine(ROUTE_SOURCE, phase === 'trail' ? driven : phase === 'trip' ? rest : plan?.path.points ?? NO_STOPS);
  };
  useEffect(() => {
    if (map) draw.current(vehicleRef.current?.current() ?? null);
  }, [map, phase, atPickup, following, plan, driven, via, dropoff]);
  useEffect(() => {
    if (map && !isChanging()) paint(map, themeRef.current);
  }, [map, stroke, paint, isChanging]);

  /* ── The pins ── */
  const showsPickup = phase !== 'trip';
  const pickupName = t('rider:map.pickup_marker', { defaultValue: 'Recogida' });
  const dropoffName = t('rider:map.dropoff_marker', { defaultValue: 'Destino' });
  useEffect(() => {
    if (!map || !pickup || !showsPickup) return;
    const marker = new mapboxgl.Marker({ element: pickupMarker(pickupName), anchor: 'center' })
      .setLngLat([pickup.longitude, pickup.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, pickup, showsPickup, pickupName]);
  useEffect(() => {
    if (!map || !dropoff) return;
    const marker = new mapboxgl.Marker({ element: dropoffMarker(dropoffName), anchor: 'bottom' })
      .setLngLat([dropoff.longitude, dropoff.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, dropoff, dropoffName]);
  useEffect(() => {
    if (!map) return;
    const markers = pending.map(({ point, number }) =>
      new mapboxgl.Marker({
        element: stopMarker(number, t('rider:map.stop_marker', { n: number, defaultValue: 'Parada {{n}}' })),
        anchor: 'center',
      })
        .setLngLat([point.longitude, point.latitude])
        .addTo(map));
    return () => { for (const marker of markers) marker.remove(); };
  }, [map, pending, t]);

  /* ── The vehicle ── */
  const hasDriver = !!driver;
  const hasDriverGlow = !!vehicleType && driverMarkerLook(vehicleType).glow;
  const driverName = t('rider:map.driver_marker', { defaultValue: 'Conductor' });
  useEffect(() => {
    if (!map || !hasDriver) return;
    let drawnAt = 0;
    let drawn: VehicleFrame | null = null;
    let lit: VehicleFrame | null = null;
    const same = (a: GeoPoint, b: GeoPoint) => a.latitude === b.latitude && a.longitude === b.longitude;
    const vehicle = createVehicleMarker(map, {
      markerType: vehicleType,
      label: driverName,
      onFrame: (frame) => {
        // A frame comes also each time the map moves: a vehicle that waits writes nothing.
        if (hasDriverGlow && (!lit || lit.heading !== frame.heading
          || lit.drawnAt.lng !== frame.drawnAt.lng || lit.drawnAt.lat !== frame.drawnAt.lat)) {
          lit = frame;
          setDriverGlowPosition(map, { ...frame.drawnAt, rotation: frame.heading });
        }
        if (drawn && drawn.alongM === frame.alongM && same(drawn.point, frame.point)) return;
        const now = performance.now();
        if (frame.moving && now - drawnAt < REDRAW_MS) return;
        drawnAt = now;
        drawn = frame;
        draw.current(frame);
      },
    });
    vehicleRef.current = vehicle;
    return () => {
      vehicle.remove();
      vehicleRef.current = null;
      // On the way out the map is already gone.
      if (hasDriverGlow && !isChanging()) setDriverGlowPosition(map, null);
    };
    // A new language only renames it (below).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, hasDriver, vehicleType, hasDriverGlow]);
  useEffect(() => vehicleRef.current?.setLabel(driverName), [map, driverName]);
  useEffect(() => {
    vehicleRef.current?.setPins([
      ...(showsPickup && pickup ? [pickupPin(pickup)] : []),
      ...pending.map((s) => stopPin(s.point)),
      ...(dropoff ? [dropoffPin(dropoff)] : []),
    ]);
  }, [map, hasDriver, vehicleType, showsPickup, pickup, pending, dropoff]);
  const street = following && !following.straight ? following.path : null;
  useEffect(() => vehicleRef.current?.followRoute(street), [map, hasDriver, vehicleType, street]);
  useEffect(() => {
    if (driver) vehicleRef.current?.moveTo(driver, driverHeading);
  }, [map, driver, driverHeading, vehicleType]);

  // Moto Deportiva glow (TG-66): a symbol layer before the style's lowest label
  // layer, so it sits under the street names and under the route. It waits for
  // its PNG; until then only the moto shows. A new theme's style starts without
  // the source, the layer and the PNG: they are added again, where the moto is
  // now (a driver who waits sends no new position).
  useEffect(() => {
    if (!map || !hasDriverGlow || !vehicleType) return;
    const cancel = addDriverGlow(map, vehicleType);
    const now = vehicleRef.current?.current();
    if (now) setDriverGlowPosition(map, { ...now.drawnAt, rotation: now.heading });
    return () => {
      cancel();
      if (!isChanging()) removeDriverGlow(map);
    };
  }, [map, hasDriverGlow, vehicleType, styleVersion, isChanging]);

  /* ── The vehicles near the pickup, while a driver is searched ── */
  useEffect(() => {
    if (!map || (!nearbyVehicles?.length && !map.getSource(NEARBY_SOURCE))) return;
    let current = true;
    void showNearbyVehicles(map, nearbyVehicles ?? [], () => current && !isChanging(), setSourceData);
    return () => { current = false; };
  }, [map, nearbyVehicles, styleVersion, setSourceData, isChanging]);

  /* ── The camera ── */
  // Counted from where the driver was: on the way back from a stop, the same street
  // is on the route twice, and the distance left grew while the ride got nearer.
  const placed = useRef<{ path: RoutePath; alongM: number } | null>(null);
  const alongM = useMemo(() => {
    if (!street || !driver) return 0;
    const lastM = placed.current?.path === street ? placed.current.alongM : null;
    placed.current = { path: street, alongM: placeOnPath(street, driver, lastM).alongM };
    return placed.current.alongM;
  }, [street, driver]);
  const view = useMemo<RideView | null>(() => {
    if (!pickup || !dropoff) return null;
    // With the line itself: a street that goes round leaves the box of its two ends.
    const ahead = street && driver ? pathAhead(street, alongM) : NO_STOPS;
    const points = phase === 'approach' ? [driver!, pickup, ...(atPickup ? NO_STOPS : ahead)]
      : phase === 'arrived' ? [pickup]
      : phase === 'trip' ? [driver!, ...via, dropoff, ...ahead]
      : [pickup, ...via, dropoff, ...driven, ...(plan?.path.points ?? NO_STOPS)];
    return {
      key: `${phase}|${pickupLat},${pickupLng}|${dropoffLat},${dropoffLng}|${waypointsKey}|${trailKey}`,
      points,
      dropoff: phase === 'approach' || phase === 'arrived' ? undefined : dropoff,
      maxZoom: phase === 'plan' || phase === 'trail' ? 16 : 17,
    };
  }, [phase, driver, pickup, dropoff, via, driven, plan, street, alongM, atPickup, pickupLat, pickupLng, dropoffLat, dropoffLng, waypointsKey, trailKey]);
  useRideCamera(map, frameRef, view, t('map.recenter', { defaultValue: 'Centrar el mapa en el viaje' }));

  /* ── The same, in words ── */
  const leftM = !driver || !pickup || !dropoff ? 0
    : street ? street.lengthM - alongM
    : (phase === 'trip' ? [...via, dropoff] : [pickup])
      .reduce((sum, point, i, points) => sum + haversineDistance(i ? points[i - 1]! : driver, point), 0);
  const routeMinutes = following?.durationS != null && following.path.lengthM > 0
    ? Math.max(1, Math.ceil((following.durationS * leftM) / following.path.lengthM / 60))
    : null;
  const scene: RideInWords['scene'] | null = phase === 'approach' ? (atPickup ? 'at_pickup' : 'approach')
    : phase === 'arrived' ? 'at_pickup'
    : phase === 'trip' ? (rideStatus === 'arrived_at_destination' ? 'at_dropoff' : 'trip')
    : ACTIVE_STATUSES.includes(rideStatus ?? '') ? 'waiting'
    : null;
  const words = useSaid(
    scene && pickup ? rideInWords({ scene, driver, pickup, leftM, minutes: etaMinutes ?? routeMinutes }, t) : null,
    `${scene}`,
  );
  useEffect(() => {
    const canvas = map?.getCanvas();
    if (words) canvas?.setAttribute('aria-describedby', wordsId);
    else canvas?.removeAttribute('aria-describedby');
  }, [map, words, wordsId]);

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;

  const box: React.CSSProperties = {
    height: '100%',
    ...(styleProp?.height == null ? { minHeight: 250 } : {}),
    ...styleProp,
  };
  return (
    <div ref={frameRef} className={`map-frame ${className ?? 'tracking-map-container'}`} style={box}>
      <MapThemeStyle />
      {unavailable ? <MapUnavailable message={t('map_unavailable.browser')} /> : (
        <>
          <div ref={containerRef} className="map-canvas" />
          <MapStatus state={state} onRetry={retry} />
        </>
      )}
      {/* Said also without the map: it is what the map shows. */}
      <p id={wordsId} className="sr-only" role="status">{words}</p>
    </div>
  );
}

const NO_STOPS: GeoPoint[] = [];
/** Of a route that is not active: never asked for. */
const NOWHERE: GeoPoint = { latitude: Number.NaN, longitude: Number.NaN };
/** A driver has the ride: their position is on its way. */
const ACTIVE_STATUSES: readonly string[] = ['accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress'];
