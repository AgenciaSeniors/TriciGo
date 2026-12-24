// ============================================================
// The map of the app's build for the web: booking, search and ride.
//
// Same base, lines and pins as RideMapView (TG-8). It used to be blue, green and red, with a
// dashed line that ran on every frame of the screen, and it kept the theme it was opened with.
// ============================================================

import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { mapStyleFor, MAP_ROUTE, MAP_THEME, type GeoPoint, type MapThemeName } from '@tricigo/utils';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { getMapFallbackCoordLngLat } from '@/config/demo';
import { useThemeStore } from '@/stores/theme.store';
import { DROP_SIZE } from '@/lib/dropShape';
import { computeBounds } from '@/lib/mapBounds';
import { isFinitePoint } from '@/lib/mapGeometry';
import { approachLines, tripLines } from '@/lib/routeLines';
import { drawLine, ensureMapboxCSS, getWebMapbox, paintBase, webPins } from '@/lib/webMap';

type WebStop = GeoPoint & { number?: number };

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
  style?: StyleProp<ViewStyle> | Record<string, unknown>;
  interactive?: boolean;
  onMapClick?: (lngLat: { lng: number; lat: number }) => void;
  onCenterChanged?: (center: { lng: number; lat: number }) => void;
  showCenterPin?: boolean;
}

// BUG-070: Run CSS injection once at module load instead of on every component mount
if (Platform.OS === 'web') ensureMapboxCSS();

// Map fallback; Havana in prod, configurable for demo (see config/demo.ts).
const HAVANA_CENTER: [number, number] = getMapFallbackCoordLngLat();

const NO_STOPS: readonly WebStop[] = [];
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
  center = HAVANA_CENTER,
  zoom = 14,
  pickup,
  dropoff,
  stops = NO_STOPS,
  routeCoords,
  driverRoute,
  style: containerStyle,
  interactive = true,
  onMapClick,
  onCenterChanged,
  showCenterPin = false,
}: WebMapViewProps, ref) {
  const gl = getWebMapbox();
  const theme: MapThemeName = useThemeStore((s) => s.resolvedScheme) === 'dark' ? 'dark' : 'light';
  const tokens = MAP_THEME[theme];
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
    drawLine(map, 'route', toPoints(routeCoords), tripLines(MAP_ROUTE.preview, tokens));
    drawLine(map, 'driver-to-pickup-route', toPoints(driverRoute), approachLines(MAP_ROUTE.approach, tokens));
  };

  useEffect(() => {
    if (!gl || !mapContainerRef.current) return;
    const map = new gl.Map({
      container: mapContainerRef.current,
      style: mapStyleFor(theme),
      center,
      zoom,
      interactive,
      attributionControl: false,
    });
    mapRef.current = map;
    loadedRef.current = false;
    map.on('style.load', () => {
      loadedRef.current = true;
      drawRef.current();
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
    // One map: what changes afterwards has its own effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);

  const shownTheme = useRef(theme);
  useEffect(() => {
    if (shownTheme.current === theme) return;
    shownTheme.current = theme;
    loadedRef.current = false;
    // With `diff` Mapbox would keep the layers and their old paint, and say nothing.
    mapRef.current?.setStyle(mapStyleFor(theme), { diff: false } as never);
  }, [theme]);

  // By value: the callers build the lists again on every render.
  const lines = JSON.stringify([routeCoords ?? null, driverRoute ?? null]);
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
  }, [onMapClick]);

  // Map center changed handler (on moveend)
  useEffect(() => {
    if (!mapRef.current || !onCenterChanged) return;
    const map = mapRef.current;
    const handler = () => {
      const c = map.getCenter();
      onCenterChanged({ lng: c.lng, lat: c.lat });
    };
    map.on('moveend', handler);
    return () => { map.off('moveend', handler); };
  }, [onCenterChanged]);

  const places = JSON.stringify([pickup ?? null, dropoff ?? null, stops].map((p) => p && (Array.isArray(p) ? p : [p]).filter(isFinitePoint).map((q) => lngLat(q as GeoPoint))));
  const stopNumbers = stops.flatMap((stop) => (isFinitePoint(stop) ? [stop.number] : [])).map((number, i) => number ?? i + 1).join();
  const pins = useMemo(() => {
    const [from, to, between] = JSON.parse(places) as ([number, number][] | null)[];
    return { from: from?.[0], to: to?.[0], between: between ?? [] };
  }, [places]);

  useEffect(() => {
    const map = mapRef.current;
    if (!gl || !map) return;
    const put = (element: HTMLElement, at: [number, number], anchor: 'center' | 'bottom') =>
      new gl.Marker({ element, anchor }).setLngLat(at).addTo(map);
    const markers = [
      ...(pins.from ? [put(webPins.pickup(tokens), pins.from, 'center')] : []),
      ...pins.between.map((at, i) => put(webPins.stop(tokens, Number(stopNumbers.split(',')[i])), at, 'center')),
      ...(pins.to ? [put(webPins.dropoff(tokens), pins.to, 'bottom')] : []),
    ];
    return () => markers.forEach((marker) => marker.remove());
  }, [gl, pins, stopNumbers, tokens]);

  // The trip in view, when it changes and only then: a new route does not move it (BUG-286).
  useEffect(() => {
    if (!pins.from || !pins.to) return;
    const box = computeBounds([pins.from, ...pins.between, pins.to]);
    if (box) mapRef.current?.fitBounds([box.sw, box.ne], { padding: PADDING, duration: reducedMotion ? 0 : 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins]);

  if (!gl) return <View style={[{ flex: 1, backgroundColor: tokens.base.land }, containerStyle as ViewStyle]} />;

  return (
    <View style={[{ flex: 1, position: 'relative', backgroundColor: tokens.base.land }, containerStyle as ViewStyle]}>
      <div
        ref={mapContainerRef}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
      />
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
