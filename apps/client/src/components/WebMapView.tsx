// ============================================================
// The map of the app's build for the web: booking, search and ride.
//
// Same base, lines and pins as RideMapView (TG-8). It used to be blue, green and red, with a
// dashed line that ran on every frame of the screen, and it kept the theme it was opened with.
// ============================================================

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Text } from '@tricigo/ui/Text';
import { createMapboxWebMap, MAP_ROUTE, MIN_PICK_ZOOM, setWebMapOrnamentsInset, type GeoPoint } from '@tricigo/utils';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { getMapFallbackCoordLngLat, getMapFallbackZoom } from '@/config/demo';
import { DROP_SIZE } from '@/lib/dropShape';
import { computeBounds } from '@/lib/mapBounds';
import { isFinitePoint } from '@/lib/mapGeometry';
import { approachLines, tripLines } from '@/lib/routeLines';
import { drawLine, ensureMapboxCSS, getWebMapbox, paintBase, webPins } from '@/lib/webMap';
import { useWebMapStyle } from '@/hooks/useWebMapStyle';
import { MapVeil } from './map/mapStyle';
import type { VehicleMarker } from './map/vehicleMarker';

type WebStop = GeoPoint & { number?: number; done?: boolean };

export interface WebVehicle extends GeoPoint {
  marker: VehicleMarker;
  heading: number | null;
  /** Under 1, the position is the one kept in the browser. */
  opacity?: number;
}

interface WebMapViewProps {
  center?: [number, number]; // [lng, lat]
  zoom?: number;
  pickup?: GeoPoint | null;
  dropoff?: GeoPoint | null;
  /** `number`: the one the stop has in the trip, when the ones before it are gone. */
  stops?: readonly WebStop[];
  /** The trip as [lat, lng] pairs, the order fetchRoute answers in. */
  routeCoords?: [number, number][];
  /** The driver's way to the pickup, also [lat, lng]. */
  driverRoute?: [number, number][] | null;
  /** The passenger is on board: the trip is the wide line. */
  travelling?: boolean;
  /** The vehicle of the ride, or the ones around the pickup. */
  vehicles?: readonly WebVehicle[];
  /** Where to look, when the ride is followed. Without it the trip is framed when it changes. */
  camera?: { centerCoordinate: [number, number]; zoomLevel: number } | null;
  /** The rider moved the map with their hand. */
  onGesture?: () => void;
  style?: StyleProp<ViewStyle> | Record<string, unknown>;
  interactive?: boolean;
  onMapClick?: (lngLat: { lng: number; lat: number }) => void;
  /** `tooFar`: seen from so far that the center is nobody's door (TG-33). */
  onCenterChanged?: (center: { lng: number; lat: number }, tooFar: boolean) => void;
  showCenterPin?: boolean;
  /** What the screen draws over the map's top edge: the logo and the "i", in that corner, go under it. */
  topCover?: number;
}

// BUG-070: Run CSS injection once at module load instead of on every component mount
if (Platform.OS === 'web') ensureMapboxCSS();

/** Without a center: the whole island, never a city that may not be theirs (TG-33). */
const FALLBACK_CENTER: [number, number] = getMapFallbackCoordLngLat();

const NO_STOPS: readonly WebStop[] = [];
const NO_VEHICLES: readonly WebVehicle[] = [];
/** The room of the drop above its point, and of a disc around it. */
const PADDING = { top: DROP_SIZE.height + 9, bottom: 30, left: 30, right: 30 };

const toPoints = (pairs: readonly [number, number][] | null | undefined): GeoPoint[] =>
  (pairs ?? []).map(([latitude, longitude]) => ({ latitude, longitude })).filter(isFinitePoint);
const lngLat = (p: GeoPoint): [number, number] => [p.longitude, p.latitude];

export interface WebMapViewRef {
  flyTo: (lng: number, lat: number, zoom?: number) => void;
  getCenter: () => { lng: number; lat: number } | null;
}

export const WebMapView = forwardRef<WebMapViewRef, WebMapViewProps>(function WebMapView({
  center,
  zoom = 14,
  pickup,
  dropoff,
  stops = NO_STOPS,
  routeCoords,
  driverRoute,
  travelling = false,
  vehicles = NO_VEHICLES,
  camera = null,
  onGesture,
  style: containerStyle,
  interactive = true,
  onMapClick,
  onCenterChanged,
  showCenterPin = false,
  topCover = 0,
}: WebMapViewProps, ref) {
  const gl = getWebMapbox();
  const { t } = useTranslation('rider');
  const look = useWebMapStyle();
  const { theme, tokens, styleURL, attempt, onLoaded } = look;
  // The map outlives the theme it was opened with: who hears that a style loaded is the one of now.
  // Set in the same pass that asks for the style, before it (the effects run in order).
  const onLoadedRef = useRef(onLoaded);
  useEffect(() => { onLoadedRef.current = onLoaded; }, [onLoaded]);
  const reducedMotion = useReducedMotion();
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<import('mapbox-gl').Map | null>(null);
  /** The style on the map takes layers. `isStyleLoaded()` also says no while tiles come, and the route was lost. */
  const loadedRef = useRef(false);

  // What the map shows now. A new style drops every layer, so all of it is drawn again from here.
  const drawRef = useRef(() => undefined as void);
  drawRef.current = () => {
    const map = mapRef.current;
    if (!map || !loadedRef.current) return;
    paintBase(map, theme);
    drawLine(map, 'route', toPoints(routeCoords), tripLines(travelling ? MAP_ROUTE.active : MAP_ROUTE.preview, tokens));
    drawLine(map, 'driver-to-pickup-route', toPoints(driverRoute), approachLines(MAP_ROUTE.approach, tokens));
  };

  useEffect(() => {
    if (!gl || !mapContainerRef.current) return;
    // The Mapbox logo and the attribution stay on the map (Mapbox's terms). At the top: what the
    // screens draw over this map (the address, the minutes) is in the middle of its bottom edge.
    const map = createMapboxWebMap(gl, {
      container: mapContainerRef.current,
      style: styleURL,
      center: center ?? FALLBACK_CENTER,
      zoom: center ? zoom : getMapFallbackZoom(mapContainerRef.current.clientWidth),
      interactive,
    }, 'top-left');
    mapRef.current = map;
    loadedRef.current = false;
    map.on('style.load', () => {
      loadedRef.current = true;
      drawRef.current();
      onLoadedRef.current();
    });
    // The container gets its size after the first layout.
    map.on('load', () => map.resize());
    const frame = requestAnimationFrame(() => map.resize());
    return () => {
      cancelAnimationFrame(frame);
      map.remove();
      mapRef.current = null;
      loadedRef.current = false;
    };
    // One map, and another one to try again: what changes afterwards has its own effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, attempt]);

  useEffect(() => {
    if (mapRef.current) setWebMapOrnamentsInset(mapRef.current, 'top-left', topCover);
  }, [topCover, gl, attempt]);

  const shownStyle = useRef({ styleURL, attempt });
  useEffect(() => {
    const before = shownStyle.current;
    shownStyle.current = { styleURL, attempt };
    // A map that was just built has it already.
    if (before.styleURL === styleURL || before.attempt !== attempt) return;
    loadedRef.current = false;
    // With `diff` Mapbox would keep the layers and their old paint, and say nothing.
    mapRef.current?.setStyle(styleURL, { diff: false } as never);
  }, [styleURL, attempt]);

  // By value: the callers build the lists again on every render.
  const lines = JSON.stringify([travelling, routeCoords ?? null, driverRoute ?? null]);
  useEffect(() => { drawRef.current(); }, [lines]);

  // Expose imperative methods (flyTo, getCenter)
  useImperativeHandle(ref, () => ({
    flyTo: (lng: number, lat: number, zoom = 16) => {
      mapRef.current?.flyTo({ center: [lng, lat], zoom, duration: reducedMotion ? 0 : 1000 });
    },
    getCenter: () => {
      if (!mapRef.current) return null;
      const c = mapRef.current.getCenter();
      return { lng: c.lng, lat: c.lat };
    },
  }));

  // Map click handler
  useEffect(() => {
    if (!mapRef.current || !onMapClick) return;
    const map = mapRef.current;
    const handler = (e: import('mapbox-gl').MapMouseEvent) => {
      onMapClick({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    };
    map.on('click', handler);
    return () => { map.off('click', handler); };
  }, [onMapClick, attempt]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !onGesture) return;
    // The wheel, a pinch and a double tap bring the event of the hand with them; the camera does not.
    const zoomed = (e: object) => { if ('originalEvent' in e && e.originalEvent) onGesture(); };
    map.on('dragstart', onGesture);
    map.on('zoomstart', zoomed);
    return () => {
      map.off('dragstart', onGesture);
      map.off('zoomstart', zoomed);
    };
  }, [onGesture, attempt]);

  // Map center changed handler (on moveend)
  useEffect(() => {
    if (!mapRef.current || !onCenterChanged) return;
    const map = mapRef.current;
    const handler = () => {
      const c = map.getCenter();
      onCenterChanged({ lng: c.lng, lat: c.lat }, map.getZoom() < MIN_PICK_ZOOM);
    };
    map.on('moveend', handler);
    return () => { map.off('moveend', handler); };
  }, [onCenterChanged, attempt]);

  const places = JSON.stringify([pickup ?? null, dropoff ?? null, stops].map((p) => p && (Array.isArray(p) ? p : [p]).filter(isFinitePoint).map((q) => lngLat(q as GeoPoint))));
  const stopLooks = JSON.stringify(stops.filter((stop) => isFinitePoint(stop)).map(({ number, done }, i) => ({ number: number ?? i + 1, done: !!done })));
  const pins = useMemo(() => {
    const [from, to, between] = JSON.parse(places) as ([number, number][] | null)[];
    return { from: from?.[0], to: to?.[0], between: between ?? [] };
  }, [places]);

  useEffect(() => {
    const map = mapRef.current;
    if (!gl || !map) return;
    const looks = JSON.parse(stopLooks) as { number: number; done: boolean }[];
    const put = (element: HTMLElement, at: [number, number], anchor: 'center' | 'bottom') =>
      new gl.Marker({ element, anchor }).setLngLat(at).addTo(map);
    const markers = [
      ...(pins.from ? [put(webPins.pickup(tokens), pins.from, 'center')] : []),
      ...pins.between.map((at, i) => put(webPins.stop(tokens, looks[i]!), at, 'center')),
      ...(pins.to ? [put(webPins.dropoff(tokens), pins.to, 'bottom')] : []),
    ];
    return () => markers.forEach((marker) => marker.remove());
  }, [gl, pins, stopLooks, tokens, attempt]);

  // After the pins, so they are on top of them.
  const cars = JSON.stringify(vehicles.filter(isFinitePoint));
  useEffect(() => {
    const map = mapRef.current;
    if (!gl || !map) return;
    const markers = (JSON.parse(cars) as WebVehicle[]).map(({ marker, heading, opacity = 1, ...at }) =>
      new gl.Marker({
        element: webPins.vehicle(marker, opacity),
        rotation: marker.turnBy === null ? 0 : ((heading ?? 0) + marker.turnBy + 360) % 360,
        rotationAlignment: 'map',
      }).setLngLat(lngLat(at)).addTo(map));
    return () => markers.forEach((marker) => marker.remove());
  }, [gl, cars, attempt]);

  const followed = camera !== null;
  useEffect(() => {
    if (!camera) return;
    mapRef.current?.easeTo({ center: camera.centerCoordinate, zoom: camera.zoomLevel, duration: reducedMotion || !loadedRef.current ? 0 : 900 });
    // The setting says how to move, not when.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, attempt]);

  // The trip in view, when it changes and only then: a new route does not move it (BUG-286).
  useEffect(() => {
    if (followed || !pins.from || !pins.to) return;
    const box = computeBounds([pins.from, ...pins.between, pins.to]);
    if (box) mapRef.current?.fitBounds([box.sw, box.ne], { padding: PADDING, duration: reducedMotion ? 0 : 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins, attempt]);

  if (!gl) {
    return (
      <View style={[{ flex: 1, backgroundColor: tokens.base.land, alignItems: 'center', justifyContent: 'center', padding: 16 }, containerStyle as ViewStyle]}>
        <Text accessibilityRole="alert" style={{ color: tokens.base.label, textAlign: 'center' }}>{t('map.unavailable')}</Text>
      </View>
    );
  }

  return (
    <View style={[{ flex: 1, position: 'relative', backgroundColor: tokens.base.land }, containerStyle as ViewStyle]}>
      <div
        ref={mapContainerRef}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
      <MapVeil key={`veil-${look.load}`} map={look} />
      {showCenterPin && (
        <div
          data-testid="web-center-pin"
          style={{
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -100%)',
            pointerEvents: 'none',
            zIndex: 10,
            lineHeight: 0,
          }}
          ref={(el) => { el?.replaceChildren(webPins.dropoff(tokens)); }}
        />
      )}
    </View>
  );
});
