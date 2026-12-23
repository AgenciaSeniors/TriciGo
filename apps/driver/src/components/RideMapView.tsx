import React, { useState, useMemo, useEffect, useRef, useImperativeHandle, useCallback, forwardRef } from 'react';
import { View, Text, Animated, Pressable, StyleSheet, Platform, Image, ActivityIndicator } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '@tricigo/theme';
import { useTranslation } from '@tricigo/i18n';
import { MAP_STYLE_LIGHT, MAP_STYLE_NAV_NIGHT, MAP_COLORS, MARKER, ROUTE, snapDriverToRoute, smoothHeading, vehicleMarkerRotationOffset, useAnimatedCoordinate, mapLabelLocale, mapboxOrnaments, createMapboxWebMap, setWebMapOrnamentsInset, MAP_ORNAMENT_MARGIN, type MapOrnamentCovers } from '@tricigo/utils';
import type { NearbyVehicle, DemandHotspot, PopularLocation } from '@tricigo/types';
import { StopMarker } from '@tricigo/ui';
import { useSampledAnimatedValues } from '@tricigo/ui/hooks/useSampledAnimatedValues';
import { HotspotPulseMarker } from './HotspotPulseMarker';
import { PopularLocationPin } from './PopularLocationPin';
import { useMapboxReady } from '../hooks/useMapboxReady';
import { mapLogger } from '@tricigo/utils';
import { useDriverRideStore } from '@/stores/ride.store';
import { measuredTripSheet, useTripSheetStore } from '@/stores/tripSheet.store';
import { tripSheetTopInset, tripMapPadding, tripSheetHeight } from '@/utils/tripSheet';
import { TripMapLoading } from './trip/TripMapLoading';
import { loadNativeMapbox } from '@/lib/nativeMapbox';

/** A loaded style is usable even when slow or missing tiles prevent a full-render event. */
export const TRIP_MAP_COVER_MAX_MS = 5000;

// Native map (iOS/Android)
const MapboxGL: any = loadNativeMapbox();

// Ensure Mapbox access token is set SYNCHRONOUSLY before any MapView
// is instantiated. This runs once per process (guarded by module-scoped
// flag). Release builds on Android race between _layout's setAccessToken
// and the first MapView mount — calling it here guarantees the token is
// in place before React returns the MapView element to the native bridge.
let _mapboxTokenApplied = false;
function ensureMapboxToken() {
  if (_mapboxTokenApplied || Platform.OS === 'web' || !MapboxGL) return;
  try {
    const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '';
    if (!token) return; // can't apply without a token; caller will retry
    MapboxGL.setAccessToken(token);
    // BUG-216: removed setWellKnownTileServer call — deprecated in
    // @rnmapbox/maps newer versions. The tile server is auto-detected
    // from the access token (Mapbox tokens always use Mapbox tiles).
    // The call was logging "[error] setWellKnownTileServer is deprecated"
    // on every dev-client open — pure noise, no functional impact.
    if (typeof MapboxGL.setTelemetryEnabled === 'function') {
      MapboxGL.setTelemetryEnabled(false);
    }
    _mapboxTokenApplied = true;
  } catch {
    // If it fails, _layout.tsx useEffect retry will pick it up
  }
}
ensureMapboxToken();

// Web map (browser) — conditional import
let mapboxgl: any = null;
if (Platform.OS === 'web') {
  try {
    mapboxgl = require('mapbox-gl');
    require('mapbox-gl/dist/mapbox-gl.css');
  } catch {
    // fallback to grid if mapbox-gl not available on web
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
   * Optional intermediate waypoints (passenger added stops). When set, the
   * driver map renders a numbered StopMarker per waypoint and the polyline
   * (passed in via routeCoordinates) should already include the detour
   * through them — see useActiveTripMapData in DriverTripView.tsx.
   */
  waypointLocations?: GeoPoint[];
  /** Status per waypoint (same order as waypointLocations). Drives the
   *  StopMarker pulse: the first 'current' one pulses. */
  waypointStatuses?: Array<'pending' | 'current' | 'completed'>;
  heatmapData?: { latitude: number; longitude: number; intensity: number }[];
  height?: number;
  /** When true, use dark navigation style (no active ride / idle) */
  darkStyle?: boolean;
  /** Called when user taps the recenter button */
  onRecenter?: () => void;
  /**
   * Distance (px) from the bottom edge to anchor the recenter button.
   * When set, the button floats bottom-right (above the bottom sheet)
   * instead of its default top-right corner — used by the driver home so
   * it never collides with the "En Línea" header pill. Omit for the
   * legacy top-right placement (e.g. embedded trip maps).
   */
  recenterBottom?: number;
  /**
   * TG-8: how much of the map's bottom is covered now (the home sheet), measured by
   * the screen. The Mapbox logo and the "i" sit one margin above it, bottom-left.
   * Omitted: at `recenterBottom`, as before. The trip map uses its measured sheet.
   * Pass the measured covers (`{ mapHeight, top, bottom }`) to keep them under the header too.
   */
  ornamentsBottom?: number | MapOrnamentCovers;
  /** Vehicle type for the driver marker icon */
  vehicleType?: 'triciclo' | 'moto' | 'auto' | 'confort' | string;
  /** When true, camera follows driver position with heading rotation */
  followMode?: boolean;
  /** Heading in degrees for camera rotation (from GPS compass) */
  driverHeading?: number | null;
  /** Callback when user interacts with map (disables follow mode) */
  onUserInteraction?: () => void;
  /**
   * BUG-267 v3 — current ride status. When present and in
   * {accepted, driver_en_route, arrived_at_pickup, in_progress} the
   * camera uses a per-status cinematic profile (zoom/pitch optimized
   * for the phase of the trip) instead of the legacy fixed
   * zoom-16.5/pitch-45. Only consulted when `followMode` is true.
   */
  rideStatus?: string | null;
  /** Bottom padding offset to shift controls above bottom sheet */
  bottomOffset?: number;
  /** Additional style for the map container */
  containerStyle?: object;
  /** Other online drivers to render as peer markers (top-down vehicle icons). */
  nearbyDrivers?: NearbyVehicle[];
  /** Demand hotspots with pulse animation (top 8). */
  demandHotspots?: DemandHotspot[];
  /**
   * Popular pickup/dropoff clusters (90-day historical aggregate).
   * Rendered as static pins differentiated from the live demand
   * hotspots — see PopularLocationPin. Off by default; the home
   * screen exposes a toggle.
   */
  popularLocations?: PopularLocation[];
}

const vehicleMarkerImages: Record<string, any> = {
  triciclo: require('../../assets/vehicles/markers/triciclo.png'),
  moto: require('../../assets/vehicles/markers/moto.png'),
  // BUG-218: "auto" service is the Cuban classic almendrón, NOT the modern
  // comfort sedan. The previous auto.png was a generic modern car which
  // looked identical to confort.png on the map. auto_clasico.png is the
  // 1950s vintage car that visually identifies the standard auto service.
  auto: require('../../assets/vehicles/markers/auto_clasico.png'),
  confort: require('../../assets/vehicles/markers/confort.png'),
  mensajeria: require('../../assets/vehicles/markers/mensajeria.png'),
  bicicleta: require('../../assets/vehicles/markers/bicicleta.png'),
};

// Cargo box marker has no inherent "front" direction — keep rotation 0
// instead of spinning a square around its center as the bearing changes.
const NON_ROTATING_MARKERS = new Set<string>(['mensajeria']);

// Mapbox `centerCoordinate` uses [lng, lat]. The driver app is Cuba-only,
// so the fallback when GPS is unavailable is always La Habana.
const HAVANA_CENTER: [number, number] = [-82.3666, 23.1136];
const MAPBOX_TOKEN = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '';
// How often the driver marker's pulse is copied into state: 20 times a second.
const PULSE_SAMPLE_MS = 50;
// Both from @tricigo/utils so `useDynamicOfflineMap` downloads packs for the
// style this actually renders. A local literal here is what let the two drift.
const STYLE_DARK_NAV = MAP_STYLE_NAV_NIGHT;
const STYLE_STREETS = MAP_STYLE_LIGHT;

/** Compute bounding box from [lng, lat] coordinates */
function computeBounds(coords: [number, number][]): {
  ne: [number, number];
  sw: [number, number];
} | null {
  if (coords.length === 0) return null;
  let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  return { ne: [maxLng, maxLat], sw: [minLng, minLat] };
}

/** Convert GeoPoint to Mapbox [lng, lat] */
function toCoord(p: GeoPoint): [number, number] {
  return [p.longitude, p.latitude];
}

/**
 * BUG-Mapbox-Null-Coord: Mapbox Camera's `stop` prop crashes with
 *   `JSApplicationIllegalArgumentException: Expected NUMBER but was NULL at path $.coordinates[0]`
 * when ANY coordinate in bounds/route is NULL or NaN. ride_location_events
 * occasionally land in DB with null lat/lng (GPS unavailable mid-trip).
 * This guard filters out invalid coords before they reach the native side.
 */
function isFiniteCoord(p: GeoPoint | null | undefined): p is GeoPoint {
  return (
    !!p &&
    typeof p.latitude === 'number' &&
    typeof p.longitude === 'number' &&
    Number.isFinite(p.latitude) &&
    Number.isFinite(p.longitude)
  );
}

// ── Web Mapbox GL component ─────────────────────────────────────────────────────
function WebMapboxView({
  driverLocation,
  pickupLocation,
  dropoffLocation,
  riderLocation,
  routeCoordinates,
  waypointLocations,
  waypointStatuses,
  heatmapData,
  height = 200,
  darkStyle = false,
  onRecenter,
  vehicleType,
  followMode,
  driverHeading,
  onUserInteraction,
  bottomOffset = 0,
  containerStyle,
  nearbyDrivers,
  demandHotspots,
  popularLocations,
  ornamentsBottom = 0,
}: RideMapViewProps) {
  const { t } = useTranslation('driver');
  const insets = useSafeAreaInsets();
  // Web map doesn't render waypoint markers (web is admin/desktop-only for
  // drivers; mobile is canonical). Reference to satisfy lint without
  // shipping unused renders.
  void waypointLocations;
  void waypointStatuses;
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  // TG-8: the bottom-left corner (logo and "i") stays above what covers the map: the web
  // sheet is an opaque panel across the whole bottom.
  const ornamentsBottomRef = useRef(ornamentsBottom);
  ornamentsBottomRef.current = ornamentsBottom;
  // A covers object is new on each render: compare by value.
  const ornamentsKey = JSON.stringify(ornamentsBottom);
  useEffect(() => {
    if (mapRef.current) setWebMapOrnamentsInset(mapRef.current, 'bottom-left', ornamentsBottomRef.current);
  }, [ornamentsKey]);
  const driverMarkerRef = useRef<any>(null);
  const riderMarkerRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropoffMarkerRef = useRef<any>(null);

  const MAP_STYLE = darkStyle ? STYLE_DARK_NAV : STYLE_STREETS;

  const center: [number, number] = driverLocation
    ? [driverLocation.longitude, driverLocation.latitude]
    : HAVANA_CENTER;

  // Inject CSS animation for marker pulse
  useEffect(() => {
    const style = document.createElement('style');
    style.id = 'tricigo-marker-pulse';
    style.textContent = `
      @keyframes triMarkerPulse {
        0%, 100% { box-shadow: 0 0 20px rgba(255,77,0,0.5), 0 0 40px rgba(255,77,0,0.2); transform: scale(1); }
        50% { box-shadow: 0 0 30px rgba(255,77,0,0.7), 0 0 60px rgba(255,77,0,0.35); transform: scale(1.08); }
      }
      @keyframes triRingPulse {
        0% { transform: scale(1); opacity: 0.5; }
        100% { transform: scale(2.2); opacity: 0; }
      }
      .tri-marker-container {
        position: relative;
        width: 70px;
        height: 70px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tri-marker-ring {
        position: absolute;
        width: 56px;
        height: 56px;
        border-radius: 50%;
        border: 2px solid rgba(255,77,0,0.4);
        animation: triRingPulse 2s ease-out infinite;
      }
      .tri-marker-ring:nth-child(2) { animation-delay: 0.6s; }
      .tri-marker-ring:nth-child(3) { animation-delay: 1.2s; }
      .tri-marker-icon {
        width: 52px;
        height: 52px;
        border-radius: 50%;
        background: rgba(13,13,26,0.92);
        border: 2.5px solid ${MAP_COLORS.driverSelf};
        display: flex;
        align-items: center;
        justify-content: center;
        animation: triMarkerPulse 2.5s ease-in-out infinite;
        position: relative;
        z-index: 2;
      }
      .tri-marker-icon img {
        width: 32px;
        height: 32px;
        object-fit: contain;
      }
      .tri-marker-fallback {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: ${MAP_COLORS.driverSelf};
        border: 3px solid white;
        box-shadow: 0 0 12px rgba(255,77,0,0.6);
      }
    `;
    // Also inject pickup/dropoff keyframes
    if (!document.getElementById('tricigo-map-keyframes')) {
      const kfStyle = document.createElement('style');
      kfStyle.id = 'tricigo-map-keyframes';
      kfStyle.textContent = `
        @keyframes pulse-pickup { 0%{transform:scale(1);opacity:0.6} 100%{transform:scale(2.5);opacity:0} }
        @keyframes drop-in { 0%{transform:scale(0.3);opacity:0} 60%{transform:scale(1.05)} 100%{transform:scale(1);opacity:1} }
        @media (prefers-reduced-motion: reduce) {
          .tricigo-pulse-pickup { animation: none !important; }
        }
      `;
      document.head.appendChild(kfStyle);
    }
    if (!document.getElementById('tricigo-marker-pulse')) {
      document.head.appendChild(style);
    }
    return () => {
      const existing = document.getElementById('tricigo-marker-pulse');
      if (existing) document.head.removeChild(existing);
    };
  }, []);

  // Initialize map
  useEffect(() => {
    if (!mapboxgl || !mapContainerRef.current || !MAPBOX_TOKEN) return;
    (mapboxgl as any).accessToken = MAPBOX_TOKEN;

    // TG-8: the Mapbox logo and a compact attribution stay on the map (Mapbox terms).
    const map = createMapboxWebMap(mapboxgl as any, {
      container: mapContainerRef.current,
      style: MAP_STYLE,
      center,
      zoom: 15,
      interactive: true,
    }, 'bottom-left') as any;

    // Disable rotation unless follow mode is active
    if (!followMode) {
      map.dragRotate.disable();
      map.touchZoomRotate.disableRotation();
    }

    mapRef.current = map;
    setWebMapOrnamentsInset(map, 'bottom-left', ornamentsBottomRef.current);

    return () => {
      driverMarkerRef.current?.remove();
      riderMarkerRef.current?.remove();
      pickupMarkerRef.current?.remove();
      dropoffMarkerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Driver marker
  useEffect(() => {
    if (!mapboxgl || !mapRef.current) return;
    driverMarkerRef.current?.remove();

    const pos = driverLocation
      ? [driverLocation.longitude, driverLocation.latitude]
      : HAVANA_CENTER;

    const el = document.createElement('div');
    el.className = 'tri-marker-container';

    // Resolve vehicle image URL from Expo asset
    let imgSrc = '';
    if (vehicleType && vehicleMarkerImages[vehicleType]) {
      const asset = vehicleMarkerImages[vehicleType];
      // Expo web: require() returns a number (asset ID) or { uri: string }
      if (typeof asset === 'number') {
        // For Expo web, we need to resolve the asset URI
        try {
          const { Asset } = require('expo-asset');
          const resolved = Asset.fromModule(asset);
          imgSrc = resolved.uri || resolved.localUri || '';
        } catch {
          imgSrc = '';
        }
      } else if (asset?.uri) {
        imgSrc = asset.uri;
      }
    }

    el.innerHTML = `
      <div class="tri-marker-ring"></div>
      <div class="tri-marker-ring"></div>
      <div class="tri-marker-ring"></div>
      <div class="tri-marker-icon">
        ${imgSrc
          ? `<img src="${imgSrc}" alt="vehicle" onerror="this.parentElement.innerHTML='<div class=\\'tri-marker-fallback\\'></div>'" />`
          : '<div class="tri-marker-fallback"></div>'
        }
      </div>
    `;

    const marker = new (mapboxgl as any).Marker({ element: el, anchor: 'center' })
      .setLngLat(pos as [number, number])
      .addTo(mapRef.current);

    driverMarkerRef.current = marker;
  }, [driverLocation, vehicleType]);

  // Pickup & Dropoff markers
  useEffect(() => {
    if (!mapboxgl || !mapRef.current) return;
    const map = mapRef.current;

    pickupMarkerRef.current?.remove();
    dropoffMarkerRef.current?.remove();

    if (pickupLocation) {
      const el = document.createElement('div');
      el.innerHTML = `<div style="position:relative;width:${MARKER.driver.ringSize}px;height:${MARKER.driver.ringSize}px;display:flex;align-items:center;justify-content:center;"><div class="tricigo-pulse-pickup" style="position:absolute;width:${MARKER.pickup.size}px;height:${MARKER.pickup.size}px;border-radius:50%;background:${MAP_COLORS.pickup};animation:pulse-pickup 2s ease-out infinite;"></div><div style="width:${MARKER.pickup.size}px;height:${MARKER.pickup.size}px;border-radius:50%;background:${MAP_COLORS.pickup};border:3px solid white;box-shadow:${MARKER.pickup.shadow};display:flex;align-items:center;justify-content:center;position:relative;z-index:1;"><div style="width:${MARKER.pickup.innerDot}px;height:${MARKER.pickup.innerDot}px;border-radius:50%;background:white;"></div></div></div>`;
      pickupMarkerRef.current = new (mapboxgl as any).Marker({ element: el })
        .setLngLat([pickupLocation.longitude, pickupLocation.latitude])
        .addTo(map);
    }

    if (dropoffLocation) {
      // BUG-281: branded TriciGo pin via CSS-only teardrop in brand orange.
      // The Expo Web variant of the driver app doesn't ship a public/ folder,
      // so we draw the pin shape with CSS (gradient fill + white inner dot)
      // instead of loading the PNG. The look matches the native MarkerView
      // pin closely enough that QA from web preview is still meaningful.
      const el = document.createElement('div');
      el.style.animation = 'drop-in 0.4s ease-out';
      el.innerHTML = `
        <div style="position:relative;width:32px;height:42px;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3));">
          <div style="position:absolute;top:0;left:0;width:32px;height:32px;background:${MAP_COLORS.brand};border:3px solid white;border-radius:50%;box-sizing:border-box;display:flex;align-items:center;justify-content:center;">
            <div style="width:11px;height:11px;border-radius:50%;background:white;"></div>
          </div>
          <div style="position:absolute;top:25px;left:8px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-top:14px solid ${MAP_COLORS.brand};"></div>
        </div>`;
      dropoffMarkerRef.current = new (mapboxgl as any).Marker({ element: el, anchor: 'bottom' })
        .setLngLat([dropoffLocation.longitude, dropoffLocation.latitude])
        .addTo(map);
    }

    // Fit bounds if both exist
    if (pickupLocation && dropoffLocation) {
      const bounds = new (mapboxgl as any).LngLatBounds()
        .extend([pickupLocation.longitude, pickupLocation.latitude])
        .extend([dropoffLocation.longitude, dropoffLocation.latitude]);
      if (driverLocation) {
        bounds.extend([driverLocation.longitude, driverLocation.latitude]);
      }
      map.fitBounds(bounds, { padding: 60, duration: 500 });
    }
  }, [pickupLocation, dropoffLocation, driverLocation]);

  // Rider real-time marker (shown during pickup phase)
  useEffect(() => {
    if (!mapboxgl || !mapRef.current) return;
    const map = mapRef.current;

    riderMarkerRef.current?.remove();

    if (riderLocation) {
      const el = document.createElement('div');
      el.innerHTML = `<div style="width:28px;height:28px;border-radius:50%;background:${MAP_COLORS.driver};border:3px solid white;box-shadow:${MARKER.driver.shadow};"></div>`;
      el.title = 'Rider';
      riderMarkerRef.current = new (mapboxgl as any).Marker({ element: el })
        .setLngLat([riderLocation.longitude, riderLocation.latitude])
        .addTo(map);
    }
  }, [riderLocation]);

  // Route polyline
  useEffect(() => {
    if (!mapRef.current || !routeCoordinates?.length) return;
    const map = mapRef.current;

    function addRoute() {
      if (map.getSource('route')) {
        if (map.getLayer('route-line')) map.removeLayer('route-line');
        if (map.getLayer('route-shadow')) map.removeLayer('route-shadow');
        map.removeSource('route');
      }
      map.addSource('route', {
        type: 'geojson',
        data: {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: routeCoordinates!.map((c: GeoPoint) => [c.longitude, c.latitude]),
          },
        },
      });
      map.addLayer({
        id: 'route-shadow',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ROUTE.shadow.color, 'line-width': ROUTE.shadow.width, 'line-opacity': ROUTE.shadow.opacity, 'line-blur': ROUTE.shadow.blur },
      });
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': ROUTE.main.color, 'line-width': ROUTE.main.width, 'line-opacity': ROUTE.main.opacity },
      });
    }

    if (map.isStyleLoaded()) addRoute();
    else map.on('load', addRoute);
  }, [routeCoordinates]);

  // Heatmap layer
  useEffect(() => {
    if (!mapRef.current || !heatmapData?.length) return;
    const map = mapRef.current;

    function addHeatmap() {
      if (map.getSource('heatmap')) {
        map.removeLayer('heatmap-layer');
        map.removeSource('heatmap');
      }
      map.addSource('heatmap', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: heatmapData!.map((p) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [p.longitude, p.latitude] },
            properties: { intensity: p.intensity },
          })),
        },
      });
      map.addLayer({
        id: 'heatmap-layer',
        type: 'heatmap',
        source: 'heatmap',
        paint: {
          'heatmap-weight': ['get', 'intensity'],
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.3, 'rgba(255,77,0,0.25)',
            0.6, 'rgba(255,77,0,0.45)',
            1, 'rgba(255,140,92,0.65)',
          ],
          'heatmap-radius': 40,
          'heatmap-opacity': 0.6,
        },
      });
    }

    if (map.isStyleLoaded()) addHeatmap();
    else map.on('load', addHeatmap);
  }, [heatmapData]);

  // Follow mode for web map
  useEffect(() => {
    if (!followMode || !driverLocation || !mapRef.current) return;
    mapRef.current.easeTo({
      center: [driverLocation.longitude, driverLocation.latitude],
      zoom: 16.5,
      pitch: 45,
      bearing: driverHeading ?? 0,
      duration: 1000,
    });
  }, [driverLocation?.latitude, driverLocation?.longitude, driverHeading, followMode]);

  return (
    <View style={{ flex: 1, height, position: 'relative' }}>
      <div ref={mapContainerRef} style={{ width: '100%', height: '100%' }} />
      {/* Recenter button — prominent orange when follow mode is off */}
      {!followMode && driverLocation && (
        <Pressable
          onPress={() => {
            if (mapRef.current && driverLocation) {
              mapRef.current.flyTo({ center: [driverLocation.longitude, driverLocation.latitude], zoom: 15 });
            }
            onRecenter?.();
          }}
          style={{
            position: 'absolute',
            top: insets.top + 12,
            right: 12,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: MAP_COLORS.driverSelf,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.3,
            shadowRadius: 4,
            elevation: 4,
          }}
          accessibilityRole="button"
          accessibilityLabel={t('map.recenter', { defaultValue: 'Recentrar' })}
        >
          <Ionicons name="navigate" size={20} color="#fff" />
        </Pressable>
      )}
    </View>
  );
}

/**
 * Reusable stylized map placeholder. PR E (2026-05-12) — extracts the
 * grid + glow + "LA HABANA" watermark already used by the no-Mapbox /
 * token-not-applied fallbacks, so the *same* placeholder can also be
 * rendered as a transient overlay above the live MapView until its
 * style finishes streaming on first install. Before this fix, that
 * gap showed up as a pure-black rectangle because navigation-night-v1's
 * default background renders dark before any tiles arrive.
 *
 * `absolute` mode (default) fills the parent — used as an overlay on
 * top of <MapboxGL.MapView>. Pass `height` to render as a standalone
 * block (legacy fallback paths).
 */
function MapFallbackGrid({ height, absolute = false }: { height?: number; absolute?: boolean }) {
  const containerStyle = absolute
    ? [webFallbackStyles.container, StyleSheet.absoluteFillObject as object]
    : [webFallbackStyles.container, { height }];
  return (
    <View style={containerStyle} pointerEvents="none">
      <View style={webFallbackStyles.gradientBase} />
      <View style={webFallbackStyles.gradientOverlay} />
      <View style={webFallbackStyles.gridContainer}>
        {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((pos, i) => (
          <View key={`h${i}`} style={[webFallbackStyles.gridLineH, { top: `${pos * 100}%` as any }]} />
        ))}
        {[0.12, 0.28, 0.42, 0.58, 0.72, 0.88].map((pos, i) => (
          <View key={`v${i}`} style={[webFallbackStyles.gridLineV, { left: `${pos * 100}%` as any }]} />
        ))}
        <View style={webFallbackStyles.diagonalLine} />
      </View>
      <View style={webFallbackStyles.cityWatermark}>
        <Text style={webFallbackStyles.cityText}>LA HABANA</Text>
      </View>
      <View style={webFallbackStyles.glowOrange} />
      <View style={webFallbackStyles.glowOrange2} />
    </View>
  );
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
    heatmapData,
    height = 200,
    darkStyle = false,
    onRecenter,
    recenterBottom,
    ornamentsBottom,
    vehicleType,
    followMode,
    driverHeading,
    onUserInteraction,
    nearbyDrivers,
    demandHotspots,
    popularLocations,
    rideStatus,
  }: RideMapViewProps,
  ref: React.Ref<RideMapViewRef>,
) {
  const insets = useSafeAreaInsets();
  const activeTripId = useDriverRideStore((s) => s.activeTrip?.id);
  const activeTripDone = useDriverRideStore((s) => s.activeTrip?.status === 'completed');
  // TG8-08: only a measure of the sheet on screen now; the trip sheet's is dropped once the
  // summary replaces it with the same ride.
  const measuredSheetHeight = useTripSheetStore((s) => measuredTripSheet(s, activeTripId, activeTripDone ? 'complete' : 'trip'));
  const isTripMap = !!rideStatus && !!activeTripId;
  const tripSizes = { windowH: height, topInset: tripSheetTopInset(insets.top), bottomInset: insets.bottom };
  const sheetHeight = isTripMap
    ? measuredSheetHeight ?? tripSheetHeight(tripSizes, 1)
    : 0;
  // TG-8: what covers the map's bottom, for the Mapbox logo and the "i" (bottom-left):
  // the trip's measured sheet plus the gap "Recentrar" keeps, or what the home screen
  // measured (its sheet at rest), or the recenter button's height on older callers.
  const ornamentCover = isTripMap
    ? sheetHeight + 12 - MAP_ORNAMENT_MARGIN
    : ornamentsBottom ?? Math.max(0, (recenterBottom ?? MAP_ORNAMENT_MARGIN) - MAP_ORNAMENT_MARGIN);
  const cameraPadding = isTripMap
    ? tripMapPadding(tripSizes, sheetHeight)
    : { paddingTop: 80, paddingRight: 60, paddingBottom: 360, paddingLeft: 60 };
  // Synchronous re-check: if Mapbox token wasn't applied at module load
  // (e.g. native bridge wasn't ready), apply it NOW before we return any
  // MapView element. Idempotent — guarded by module-scoped flag.
  ensureMapboxToken();

  // BUG-209 v2: the module-scoped flag _mapboxTokenApplied does NOT
  // trigger React re-renders when it flips. Previous version returned
  // a "LA HABANA" grid placeholder when the flag was false at first
  // render and stayed stuck on it forever (until the user killed the
  // app and reopened — that re-mounted the component, picking up the
  // now-applied flag).
  //
  // Now: track the flag in React state, and run a retry loop that
  // polls every 250ms up to 2.5s. If the token is still not applied
  // after 10 attempts, give up and let MapView render anyway — at
  // worst a gray tile shows briefly until the next region change
  // triggers a re-fetch (matches the client app behaviour, which
  // never had this guard and works fine).
  const [tokenApplied, setTokenApplied] = useState(_mapboxTokenApplied);
  useEffect(() => {
    if (tokenApplied || Platform.OS === 'web') return;
    let attempts = 0;
    const interval = setInterval(() => {
      ensureMapboxToken();
      if (_mapboxTokenApplied) {
        setTokenApplied(true);
        clearInterval(interval);
      } else if (++attempts >= 10) {
        // Exhausted: stop blocking the MapView render. Better a gray
        // tile that auto-recovers than a permanently stuck placeholder.
        setTokenApplied(true);
        clearInterval(interval);
      }
    }, 250);
    return () => clearInterval(interval);
  }, [tokenApplied]);

  // BUG-006 v2 (gray map cold-start fix): wait for NetInfo + DNS prewarm
  // to api.mapbox.com BEFORE mounting the native MapView. This supersedes
  // the `setTimeout(0) + fetch()` fire-and-forget in _layout.tsx which
  // couldn't guarantee timing. `mapInstanceKey` is used to force a full
  // re-mount of the MapView when `onDidFailLoadingMap` fires (SDK retries
  // internally only 2x; re-mount gives it a fresh budget with DNS now
  // resolved).
  const { ready: mapboxReady, error: mapboxNetError, retry: retryMapboxReady } = useMapboxReady();
  const [mapInstanceKey, setMapInstanceKey] = useState(0);

  const { t, i18n } = useTranslation('driver');
  const cameraRef = useRef<any>(null);

  const [markerImageError, setMarkerImageError] = useState(false);
  const mapStyle = darkStyle ? STYLE_DARK_NAV : STYLE_STREETS;
  // On first install a loaded style can still have no tiles. During a trip, keep the
  // confirmed step visible until a full frame or the style's cover timeout; the idle map
  // keeps its style-loading grid.
  const [mapRendered, setMapRendered] = useState(false);
  const [styleLoaded, setStyleLoaded] = useState(false);

  useEffect(() => {
    setStyleLoaded(false);
    setMapRendered(false);
  }, [mapStyle]);

  useEffect(() => {
    if (!isTripMap || !styleLoaded || mapRendered) return;
    const timer = setTimeout(() => setMapRendered(true), TRIP_MAP_COVER_MAX_MS);
    return () => clearTimeout(timer);
  }, [isTripMap, styleLoaded, mapRendered, activeTripId, mapStyle, mapInstanceKey]);

  // BUG-006 v2: auto-retry handler. When Mapbox SDK reports it failed to
  // load (style/tile fetch ERR_NAME_NOT_RESOLVED or similar), bump the
  // MapView key to force a complete re-mount + re-run the DNS prewarm.
  // Without this the SDK gave up after 2 internal retries and stayed gray
  // until the user manually killed the app.
  const handleMapLoadFailure = useCallback((reason: string) => {
    console.warn('[RideMapView]', reason, '— forcing MapView re-mount + DNS prewarm retry');
    setStyleLoaded(false);
    setMapRendered(false);
    setMapInstanceKey((n) => n + 1);
    retryMapboxReady();
  }, [retryMapboxReady]);

  // Pulse animation for driver marker (native only)
  const useNative = Platform.OS !== 'web';
  // The loops depend on whether there is a driver position, not on the position object:
  // every GPS fix is a new object, and depending on it restarted the loops on each fix.
  const hasDriverLocation = !!driverLocation;
  const pulseAnim = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!hasDriverLocation) return;
    const anim = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.4, duration: 900, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [hasDriverLocation, pulseAnim]);

  // Outer pulse ring animation (native only)
  const ringAnim = useRef(new Animated.Value(1)).current;
  const ringOpacity = useRef(new Animated.Value(0.6)).current;
  useEffect(() => {
    if (!hasDriverLocation) return;
    const anim = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(ringAnim, { toValue: 2, duration: 1800, useNativeDriver: true }),
          Animated.timing(ringAnim, { toValue: 1, duration: 0, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.timing(ringOpacity, { toValue: 0, duration: 1800, useNativeDriver: true }),
          Animated.timing(ringOpacity, { toValue: 0.6, duration: 0, useNativeDriver: true }),
        ]),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [hasDriverLocation, ringAnim, ringOpacity]);

  // BUG-marker-position-lag: pulse ring listeners. The driver marker now
  // renders via ShapeSource+SymbolLayer (no React children), so the
  // Animated.View pulse rings can't be nested inside the marker. We mirror
  // the two animated scales into React state so CircleLayer styles can
  // consume the numeric radius. Native driver still drives the timing; the
  // copy is sampled (useSampledAnimatedValues): a listener that set state on
  // every frame re-rendered this whole map 60+ times a second.
  const pulse = useSampledAnimatedValues(
    { inner: pulseAnim, outer: ringAnim, opacity: ringOpacity },
    { inner: 1, outer: 1, opacity: 0.6 },
    PULSE_SAMPLE_MS,
  );
  const innerPulseRadiusPx = (MARKER.driver.ringSize / 2) * pulse.inner;
  const outerPulseRadiusPx = (MARKER.driver.ringSize / 2) * pulse.outer;
  const outerPulseOpacityVal = pulse.opacity;

  // Pickup pulse ring animation (native only) — BUG-218: reduced peak scale
  // from 2.5 (80px halo) to 1.5 (48px) so the pickup doesn't dominate the map.
  const pickupPulseAnim = useRef(new Animated.Value(1)).current;
  const pickupPulseOpacity = useRef(new Animated.Value(0.4)).current;
  const hasPickupLocation = !!pickupLocation;
  useEffect(() => {
    if (!hasPickupLocation) return;
    const anim = Animated.loop(
      Animated.parallel([
        Animated.sequence([
          Animated.timing(pickupPulseAnim, { toValue: 1.5, duration: 1800, useNativeDriver: true }),
          Animated.timing(pickupPulseAnim, { toValue: 1, duration: 0, useNativeDriver: true }),
        ]),
        Animated.sequence([
          Animated.timing(pickupPulseOpacity, { toValue: 0, duration: 1800, useNativeDriver: true }),
          Animated.timing(pickupPulseOpacity, { toValue: 0.4, duration: 0, useNativeDriver: true }),
        ]),
      ]),
    );
    anim.start();
    return () => anim.stop();
  }, [hasPickupLocation, pickupPulseAnim, pickupPulseOpacity]);

  // Build route GeoJSON
  // BUG-Mapbox-Null-Coord: filter null/NaN coords before passing to Mapbox
  // (ride_location_events can have null lat/lng if GPS dropped mid-trip).
  const routeGeoJSON = useMemo(() => {
    if (!routeCoordinates || routeCoordinates.length < 2) return null;
    const valid = routeCoordinates.filter(isFiniteCoord);
    if (valid.length < 2) return null;
    return {
      type: 'Feature' as const,
      geometry: { type: 'LineString' as const, coordinates: valid.map(toCoord) },
      properties: {},
    };
  }, [routeCoordinates]);

  // Build heatmap GeoJSON
  const heatmapGeoJSON = useMemo(() => {
    if (!heatmapData || heatmapData.length === 0) return null;
    return {
      type: 'FeatureCollection' as const,
      features: heatmapData.map((point, i) => ({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [point.longitude, point.latitude] },
        properties: { intensity: point.intensity, id: `heat-${i}` },
      })),
    };
  }, [heatmapData]);

  // Build peer drivers GeoJSON (top-down vehicle icons for everyone else)
  const peersGeoJSON = useMemo(() => {
    if (!nearbyDrivers || nearbyDrivers.length === 0) return null;
    return {
      type: 'FeatureCollection' as const,
      features: nearbyDrivers.map((v) => ({
        type: 'Feature' as const,
        geometry: {
          type: 'Point' as const,
          coordinates: [v.longitude, v.latitude],
        },
        properties: {
          id: v.driver_profile_id,
          icon: `marker-${v.vehicle_type || 'auto'}`,
          heading: v.heading ?? 0,
        },
      })),
    };
  }, [nearbyDrivers]);

  // Compute camera bounds — only when overview mode (followMode=false).
  // Skipping during followMode avoids the per-GPS-update recompute that
  // forced re-renders (and the now-removed fitBounds) every second
  // during in-progress trips. Pre-trip phases (accepted, arrived_at_*)
  // typically have followMode=false → bounds still compute as before.
  const bounds = useMemo(() => {
    if (followMode) return null;
    const allCoords: [number, number][] = [];
    // BUG-Mapbox-Null-Coord: filter at every push so a single bad
    // pickup/dropoff/driver/route point can't crash the Camera.
    if (routeCoordinates && routeCoordinates.length > 0) {
      routeCoordinates.forEach((c) => {
        if (isFiniteCoord(c)) allCoords.push(toCoord(c));
      });
    } else {
      if (isFiniteCoord(pickupLocation)) allCoords.push(toCoord(pickupLocation));
      if (isFiniteCoord(dropoffLocation)) allCoords.push(toCoord(dropoffLocation));
    }
    if (isFiniteCoord(driverLocation)) allCoords.push(toCoord(driverLocation));
    if (allCoords.length < 2) return null;
    return computeBounds(allCoords);
  }, [pickupLocation, dropoffLocation, driverLocation, routeCoordinates, followMode]);

  // BUG-218: force imperative fitBounds whenever bounds change. Mapbox's
  // declarative <Camera bounds=...> prop sometimes doesn't re-fit on hot
  // reload because the underlying native MapView is already mounted.
  useEffect(() => {
    if (!bounds || followMode) return;
    const camera = cameraRef.current;
    if (!camera) return;
    try {
      camera.fitBounds(bounds.ne, bounds.sw, [cameraPadding.paddingTop, cameraPadding.paddingRight, cameraPadding.paddingBottom, cameraPadding.paddingLeft], 600);
    } catch {
      // some Mapbox versions name the method differently — best-effort
    }
  }, [bounds, followMode, cameraPadding.paddingTop, cameraPadding.paddingRight, cameraPadding.paddingBottom, cameraPadding.paddingLeft]);

  // BUG-293 (Round 3): snap driver position to the route polyline.
  // Returns the projected point + the segment's bearing when the GPS is
  // within 30m of the polyline. Falls back to null when the driver
  // genuinely departed the route — caller then renders raw GPS.
  // Display-side only; ride_location_events keeps the raw lat/lng.
  const snappedDriver = useMemo(() => {
    if (!driverLocation || !routeCoordinates) return null;
    if (!Number.isFinite(driverLocation.latitude) || !Number.isFinite(driverLocation.longitude)) {
      return null;
    }
    return snapDriverToRoute(
      { latitude: driverLocation.latitude, longitude: driverLocation.longitude },
      routeCoordinates,
      30,
    );
  }, [driverLocation?.latitude, driverLocation?.longitude, routeCoordinates]);

  // Effective driver position + bearing (snapped if on-route, raw if off-route).
  const effectiveDriverCoord: [number, number] | null = driverLocation
    ? [
        snappedDriver?.longitude ?? driverLocation.longitude,
        snappedDriver?.latitude ?? driverLocation.latitude,
      ]
    : null;

  // BUG-marker-position-lag (2026-05-24): smooth interpolation between
  // discrete GPS samples so the driver's own marker glides Uber-style
  // instead of teleporting every ~200-1000 ms (GPS callback rate varies
  // by speed; throttle on upload is 1Hz but local rendering can be faster).
  const renderedDriverCoord = useAnimatedCoordinate(
    effectiveDriverCoord
      ? { latitude: effectiveDriverCoord[1], longitude: effectiveDriverCoord[0] }
      : null,
    1000,
  );

  // BUG-298: smooth the effective bearing with EMA to dampen the discrete
  // jumps that happen when `snapDriverToRoute` switches polyline segments
  // along a curve. Without this, the marker rotation "ticks" 5-15° on each
  // segment change in a smooth curve. The same EMA also bridges the gap
  // when snap goes from active → null (driver deviates) so the icon doesn't
  // flip instantly to raw GPS heading.
  //
  // Also: the CAMERA now reads `effectiveDriverHeading` instead of the
  // raw `driverHeading`, so the marker icon and the street geometry below
  // it always rotate in sync (BUG-298 root cause: camera was on raw GPS
  // heading, marker was on snapped polyline bearing — divergence in curves).
  //
  // Implementation: useState + useEffect rather than useMemo with a ref
  // mutation. Mutating a ref inside useMemo is an anti-pattern — in
  // StrictMode (Expo dev default) useMemo runs twice per render, which
  // would apply the EMA twice and over-smooth. useEffect runs once per
  // commit, after the render, so the ref + state always stay coherent.
  // Trade-off: 1 extra render per GPS update (1Hz), which is negligible.
  const lastSmoothedHeadingRef = useRef<number | null>(null);
  const [effectiveDriverHeading, setEffectiveDriverHeading] = useState<number>(0);

  useEffect(() => {
    const target =
      snappedDriver?.bearing ??
      (typeof driverHeading === 'number' && Number.isFinite(driverHeading)
        ? driverHeading
        : null);
    if (target == null) return;
    const prev = lastSmoothedHeadingRef.current;
    const next = smoothHeading(target, prev);
    lastSmoothedHeadingRef.current = next;
    setEffectiveDriverHeading(next);
    // PR G — heading source visibility on driver side. Tag whether
    // the EMA input came from the snap-to-route bearing or raw GPS.
    mapLogger.markerHeading({
      source: snappedDriver?.bearing != null ? 'snap' : 'ema',
      value: next,
      prev,
      delta: prev == null ? undefined : (((next - prev + 540) % 360) - 180),
      app: 'driver',
    });
  }, [snappedDriver?.bearing, driverHeading]);

  // Default center: driver location > Havana
  // BUG-Mapbox-Null-Coord: guard against driverLocation with null lat/lng.
  const defaultCenter: [number, number] = isFiniteCoord(driverLocation)
    ? toCoord(driverLocation)
    : HAVANA_CENTER;

  // BUG-267 v3 + Round 5 — Uber-style cinematic camera profile per ride
  // status. Active only while followMode is true AND we have a driver fix.
  // The legacy fixed zoom-16.5/pitch-45 is preserved as the fallback (when
  // rideStatus is null/unknown, e.g. idle online sessions).
  //
  // Round 5 update — PITCH MIXTO confirmed by user:
  //   Info phases (parado / llegada) → pitch BAJO + zoom alto top-down:
  //     accepted (pickup glance):       z=15.5  pitch=10  flyTo 1500
  //     arrived_at_pickup:              z=18    pitch=0   easeTo 800
  //     arrived_at_destination:         z=17.5  pitch=0   easeTo 800
  //   Nav phases (manejando) → 3D inmersivo:
  //     driver_en_route:                z=16.5  pitch=45  easeTo 1000
  //     in_progress:                    z=17.5  pitch=45  easeTo 800
  //
  // Rationale: info phases need legible street names (top-down), nav
  // phases benefit from 3D perspective (Waze/GMaps style). Earlier
  // values (z=14-17.5, pitch 0-50) were inconsistent — high pitch on
  // arrived_at_pickup made street names unreadable, low zoom on accepted
  // hid the pickup detail. Closer + status-appropriate pitch = more
  // Uber-like.
  const tripCameraProfile = useMemo(() => {
    // BUG-Mapbox-Null-Coord: also reject driverLocation with null lat/lng.
    if (!followMode || !isFiniteCoord(driverLocation)) return null;
    const driverCoord = toCoord(driverLocation);
    // BUG-298: camera bearing must match the marker bearing. Previously this
    // was `driverHeading` (raw GPS+EMA from useDriverLocation), while the
    // marker was rotated by `effectiveDriverHeading` (snap-to-route bearing).
    // The two values diverge in curves, making the icon appear "rotated wrong"
    // relative to the street pinted below. Unifying both to the snapped+EMA
    // heading keeps the icon visually aligned with the route polyline.
    const heading = effectiveDriverHeading;

    switch (rideStatus) {
      case 'accepted':
        // Info phase: close enough to see pickup neighbourhood, mild tilt
        // for spatial context, north-up so the rider thumbnail and the
        // pickup pin both stay aligned.
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 15.5,
          pitch: 10,
          heading: 0,
          animationDuration: 1500,
          animationMode: 'flyTo' as const,
        };
      case 'driver_en_route':
        // Nav phase: 3D perspective, heading-up navigation. Closer zoom
        // (16.5) than the previous 15.5 so individual streets are visible.
        // animationDuration 800ms (was 1000ms) so each ease-to completes
        // BEFORE the next GPS update fires (1000ms watch interval) —
        // avoiding the race where in-flight animations get interrupted.
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 16.5,
          pitch: 45,
          heading,
          animationDuration: 800,
          animationMode: 'easeTo' as const,
        };
      case 'arrived_at_pickup':
        // Info phase: top-down + tightest zoom so the driver can spot the
        // rider on the sidewalk. Pitch=0 keeps street labels legible.
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 18,
          pitch: 0,
          heading: 0,
          animationDuration: 800,
          animationMode: 'easeTo' as const,
        };
      case 'in_progress':
        // Nav phase: same family as driver_en_route, slightly tighter
        // zoom (17.5) for the dense city driving leg with rider on board.
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 17.5,
          pitch: 45,
          heading,
          animationDuration: 800,
          animationMode: 'easeTo' as const,
        };
      case 'arrived_at_destination':
        // Info phase (NEW — was falling through to default with random
        // values). Top-down zoom on the drop-off so the driver verifies
        // they're at the right building before tapping "Finalizar viaje".
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 17.5,
          pitch: 0,
          heading: 0,
          animationDuration: 800,
          animationMode: 'easeTo' as const,
        };
      default:
        // No status (idle online with manual follow toggle) — legacy profile.
        return {
          centerCoordinate: driverCoord,
          zoomLevel: 16.5,
          pitch: 45,
          heading,
          animationDuration: 1000,
          animationMode: 'easeTo' as const,
        };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    followMode,
    driverLocation?.latitude,
    driverLocation?.longitude,
    // BUG-298: camera now reads `effectiveDriverHeading` (snapped+smoothed)
    // instead of raw `driverHeading`. Keep both in deps so the camera
    // re-evaluates when either the snap bearing or the raw GPS heading
    // changes (the latter still feeds the smoothing when snap is null).
    driverHeading,
    effectiveDriverHeading,
    rideStatus,
  ]);

  // PR G — log camera profile transitions on the driver so QA can
  // see exactly which zoom/pitch/bearing applies for each rideStatus.
  useEffect(() => {
    if (!tripCameraProfile) return;
    mapLogger.cameraProfile({
      rideStatus: rideStatus ?? null,
      zoom: tripCameraProfile.zoomLevel ?? 0,
      pitch: tripCameraProfile.pitch ?? 0,
      bearing: tripCameraProfile.heading ?? 0,
      mode: tripCameraProfile.animationMode ?? 'easeTo',
      followMode,
      app: 'driver',
    });
  }, [tripCameraProfile, rideStatus, followMode]);

  // Expose imperative API for parent (camera control)
  useImperativeHandle(ref, () => ({
    flyTo(lat: number, lng: number, zoom = 14) {
      cameraRef.current?.flyTo([lng, lat], zoom);
    },
    recenterOnDriver() {
      // BUG-Mapbox-Null-Coord: defensive guard.
      if (isFiniteCoord(driverLocation)) {
        cameraRef.current?.flyTo(toCoord(driverLocation), 15);
      }
    },
  }), [driverLocation]);

  // ── Web: Use real Mapbox GL if available ─────────────────────────────────────
  if (!MapboxGL) {
    if (mapboxgl && Platform.OS === 'web' && MAPBOX_TOKEN) {
      return (
        <WebMapboxView
          driverLocation={driverLocation}
          pickupLocation={pickupLocation}
          dropoffLocation={dropoffLocation}
          riderLocation={riderLocation}
          routeCoordinates={routeCoordinates}
          heatmapData={heatmapData}
          height={height}
          darkStyle={darkStyle}
          onRecenter={onRecenter}
          vehicleType={vehicleType}
          followMode={followMode}
          driverHeading={driverHeading}
          onUserInteraction={onUserInteraction}
          nearbyDrivers={nearbyDrivers}
          demandHotspots={demandHotspots}
          popularLocations={popularLocations}
          ornamentsBottom={ornamentCover}
        />
      );
    }

    // Last resort: stylized dark grid fallback (no Mapbox token / offline)
    if (isTripMap) {
      return (
        <View style={{ height }}>
          <TripMapLoading status={rideStatus!} topInset={cameraPadding.paddingTop} bottomInset={cameraPadding.paddingBottom} unavailable />
        </View>
      );
    }
    return (
      <View style={[webFallbackStyles.container, { height }]}>
        <View style={webFallbackStyles.gradientBase} />
        <View style={webFallbackStyles.gradientOverlay} />
        <View style={webFallbackStyles.gridContainer} pointerEvents="none">
          {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((pos, i) => (
            <View key={`h${i}`} style={[webFallbackStyles.gridLineH, { top: `${pos * 100}%` as any }]} />
          ))}
          {[0.12, 0.28, 0.42, 0.58, 0.72, 0.88].map((pos, i) => (
            <View key={`v${i}`} style={[webFallbackStyles.gridLineV, { left: `${pos * 100}%` as any }]} />
          ))}
          <View style={webFallbackStyles.diagonalLine} />
        </View>
        <View style={webFallbackStyles.cityWatermark} pointerEvents="none">
          <Text style={webFallbackStyles.cityText}>LA HABANA</Text>
        </View>
        <View style={webFallbackStyles.glowOrange} pointerEvents="none" />
        <View style={webFallbackStyles.glowOrange2} pointerEvents="none" />
        {onRecenter && (
          <Pressable
            style={({ pressed }) => [styles.recenterBtn, pressed && { opacity: 0.7 }]}
            onPress={onRecenter}
            accessibilityLabel={t('map.center_on_me', { defaultValue: 'Centrar en mi posición' })}
            accessibilityRole="button"
          >
            <Ionicons name="locate" size={20} color="#fff" />
          </Pressable>
        )}
      </View>
    );
  }

  // ── Native: Use @rnmapbox/maps ──────────────────────────────────────────────
  // BUG-006 v2 gate: wait for NetInfo + DNS prewarm before instantiating
  // the native MapView. Without this the SDK can race with cold-start DNS
  // resolution and render permanently gray. The MapFallbackGrid is the
  // same placeholder used by BUG-209 — visually consistent. If `mapboxNetError`
  // is set (e.g. no network), show a retry button overlaid.
  if (!mapboxReady) {
    if (isTripMap) {
      return (
        <View style={{ height }}>
          <TripMapLoading status={rideStatus!} topInset={cameraPadding.paddingTop} bottomInset={cameraPadding.paddingBottom}
            offline={mapboxNetError === 'no_network'} onRetry={retryMapboxReady} />
        </View>
      );
    }
    return (
      <View style={[webFallbackStyles.container, { height }]}>
        <View style={webFallbackStyles.gradientBase} />
        <View style={webFallbackStyles.gradientOverlay} />
        <View style={webFallbackStyles.gridContainer} pointerEvents="none">
          {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((pos, i) => (
            <View key={`h${i}`} style={[webFallbackStyles.gridLineH, { top: `${pos * 100}%` as any }]} />
          ))}
          {[0.12, 0.28, 0.42, 0.58, 0.72, 0.88].map((pos, i) => (
            <View key={`v${i}`} style={[webFallbackStyles.gridLineV, { left: `${pos * 100}%` as any }]} />
          ))}
          <View style={webFallbackStyles.diagonalLine} />
        </View>
        <View style={webFallbackStyles.glowOrange} pointerEvents="none" />
        <View style={webFallbackStyles.glowOrange2} pointerEvents="none" />
        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, justifyContent: 'center', alignItems: 'center' }} pointerEvents="box-none">
          <ActivityIndicator size="large" color="#fff" />
          <Text style={{ color: '#fff', marginTop: 12, fontSize: 14 }}>
            {mapboxNetError === 'no_network'
              ? t('network.offline', { ns: 'common', defaultValue: 'Sin conexión' })
              : t('map.preparing', { defaultValue: 'Preparando mapa…' })}
          </Text>
          {mapboxNetError === 'no_network' && (
            <Pressable
              onPress={retryMapboxReady}
              style={{ marginTop: 16, paddingHorizontal: 20, paddingVertical: 10, backgroundColor: 'rgba(255,255,255,0.15)', borderRadius: 8 }}
            >
              <Text style={{ color: '#fff', fontWeight: '600' }}>{t('common.retry', { defaultValue: 'Reintentar' })}</Text>
            </Pressable>
          )}
        </View>
      </View>
    );
  }

  // BUG-209 (6) v2: while the token-retry effect (above) is still trying,
  // show the stylized grid placeholder so the user sees SOMETHING instead
  // of a flash of gray Mapbox tile. The state-driven gate ensures we
  // automatically swap to the real MapView the moment the token applies
  // (or after the 2.5s retry budget is exhausted) — no app restart needed.
  if (!tokenApplied) {
    if (isTripMap) {
      return (
        <View style={{ height }}>
          <TripMapLoading status={rideStatus!} topInset={cameraPadding.paddingTop} bottomInset={cameraPadding.paddingBottom} />
        </View>
      );
    }
    return (
      <View style={[webFallbackStyles.container, { height }]}>
        <View style={webFallbackStyles.gradientBase} />
        <View style={webFallbackStyles.gradientOverlay} />
        <View style={webFallbackStyles.gridContainer} pointerEvents="none">
          {[0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((pos, i) => (
            <View key={`h${i}`} style={[webFallbackStyles.gridLineH, { top: `${pos * 100}%` as any }]} />
          ))}
          {[0.12, 0.28, 0.42, 0.58, 0.72, 0.88].map((pos, i) => (
            <View key={`v${i}`} style={[webFallbackStyles.gridLineV, { left: `${pos * 100}%` as any }]} />
          ))}
          <View style={webFallbackStyles.diagonalLine} />
        </View>
        <View style={webFallbackStyles.glowOrange} pointerEvents="none" />
        <View style={webFallbackStyles.glowOrange2} pointerEvents="none" />
      </View>
    );
  }

  return (
    <View style={{ height, borderRadius: 0, overflow: 'hidden', position: 'relative' }}
      accessibilityLabel={t('a11y.ride_map', { ns: 'common' })}
      accessibilityRole="image"
    >
      <MapboxGL.MapView
        // BUG-006 v2: `key` change forces full re-mount of the native
        // MapView. `handleMapLoadFailure` bumps this key when the SDK
        // gives up after its 2 internal retries — gives Mapbox a fresh
        // budget with DNS now resolved by our prewarm hook.
        key={mapInstanceKey}
        style={{ flex: 1 }}
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        styleURL={mapStyle}
        localizeLabels={{ locale: mapLabelLocale(i18n.language) }}
        // TG-8: the Mapbox logo and attribution stay on the map (Mapbox terms),
        // bottom-left at the height of the recenter button, above the sheet.
        {...mapboxOrnaments(ornamentCover)}
        compassEnabled={false}
        scaleBarEnabled={false}
        // A full frame removes the cover immediately; a loaded style starts its bounded wait.
        onDidFinishLoadingStyle={() => {
          setStyleLoaded(true);
          if (!isTripMap) setMapRendered(true);
        }}
        onDidFinishRenderingMapFully={() => setMapRendered(true)}
        onDidFailLoadingMap={() => {
          // First-install network race or DNS not yet resolved. BUG-006 v2:
          // bump key + retry prewarm so the SDK gets another shot instead
          // of staying gray forever until app restart.
          handleMapLoadFailure('onDidFailLoadingMap — Mapbox style/tile fetch failed');
        }}
        onMapLoadingError={(e: any) => {
          // BUG-006 v2: also handle the generic load error (different
          // event in some SDK versions). Same auto-recovery path.
          handleMapLoadFailure(`onMapLoadingError — ${String(e?.nativeEvent?.error ?? e?.message ?? e)}`);
        }}
        // BUG-291 v2: onRegionWillChange is deprecated in @rnmapbox/maps v10
        // AND fires with isUserInteraction=true on programmatic camera moves
        // (every GPS update triggers a follow-camera animation that the
        // library mis-tags as a user gesture). That flipped followMode off
        // within a second of accepting a ride, freezing the camera for the
        // rest of the trip. onTouchStart is the same pattern the client app
        // uses and only fires on real finger contact.
        //
        // Fire on EVERY touch during an active trip (not only while followMode
        // is currently true) so each gesture resets the 8s auto-resume timer in
        // the parent. Gating on followMode detached the handler after the first
        // touch, so the camera re-locked 8s after the FIRST gesture even while
        // the driver kept interacting. Mirrors the client (gates on a stable
        // "ride active" signal). Idle home passes no onUserInteraction → no-op.
        onTouchStart={onUserInteraction ? () => onUserInteraction() : undefined}
      >
        <MapboxGL.Camera
          ref={cameraRef}
          padding={isTripMap ? cameraPadding : undefined}
          defaultSettings={{ centerCoordinate: defaultCenter, zoomLevel: 14 }}
          // No minZoomLevel during the trip: clamping zoom-out to z14 made the
          // map "spring back" when the driver pinched out to see the wider
          // route (matches the client's BUG-231 v2 fix, which removed it for
          // the same reason). Losing context is already prevented by the 8s
          // follow auto-resume + the recenter button.
          {...(tripCameraProfile
            ? tripCameraProfile
            : !driverLocation && bounds
              ? {
                  // Initial fit while driverLocation is loading. Once we have
                  // a driverLocation, we never go back to bounds — that was
                  // the cause of the zoom-out oscillation: each Lockito coord
                  // update triggered Mapbox to re-evaluate the camera with
                  // bounds whenever followMode flipped to false transiently,
                  // forcing a 16.5 → 12.8 zoom each time.
                  bounds: {
                    ne: bounds.ne,
                    sw: bounds.sw,
                    ...cameraPadding,
                  },
                  animationDuration: 600,
                }
              : {} // followMode=false WITH driverLocation: leave camera where the user left it
          )}
        />
        {routeGeoJSON && (
          <MapboxGL.ShapeSource id="route" shape={routeGeoJSON}>
            <MapboxGL.LineLayer
              id="routeShadow"
              style={{ lineColor: ROUTE.shadow.color, lineWidth: ROUTE.shadow.width, lineOpacity: ROUTE.shadow.opacity, lineBlur: ROUTE.shadow.blur, lineCap: 'round', lineJoin: 'round' }}
            />
            <MapboxGL.LineLayer
              id="routeLine"
              style={{ lineColor: ROUTE.main.color, lineWidth: ROUTE.main.width, lineOpacity: ROUTE.main.opacity, lineCap: 'round', lineJoin: 'round' }}
            />
          </MapboxGL.ShapeSource>
        )}
        {dropoffLocation && (
          // BUG-218: MarkerView (not PointAnnotation) so coordinate updates
          // are picked up. Anchor at bottom-center so the pin tip lands on
          // the GPS point.
          // BUG-281: branded TriciGo pin (transparent silhouette tinted to
          // brand orange) replaces the previous red circle + tail combo.
          <MapboxGL.MarkerView id="dropoff" coordinate={isFiniteCoord(dropoffLocation) ? toCoord(dropoffLocation) : HAVANA_CENTER} anchor={{ x: 0.5, y: 1 }}>
            {/* BUG-285 — wrapper needs explicit width/height so MarkerView
                doesn't lay it out as 0×0 (which made the dropoff pin
                disappear during the trip even though the route polyline
                rendered correctly). */}
            <View
              style={{
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                shadowColor: '#000',
                shadowOpacity: 0.3,
                shadowRadius: 4,
                shadowOffset: { width: 0, height: 2 },
                elevation: 6,
              }}
            >
              <Image
                source={require('../../assets/markers/dropoff-pin.png')}
                style={{ width: 44, height: 44, tintColor: MAP_COLORS.brand }}
                resizeMode="contain"
                accessibilityLabel={t('trip.dropoff_address', { defaultValue: 'Destino' })}
              />
            </View>
          </MapboxGL.MarkerView>
        )}
        {isFiniteCoord(riderLocation) && (
          <MapboxGL.PointAnnotation id="rider" coordinate={toCoord(riderLocation)}>
            <View style={styles.riderMarker} accessibilityLabel={t('map.rider_location', { defaultValue: 'Ubicación del pasajero' })} />
          </MapboxGL.PointAnnotation>
        )}
        {/* Hoisted vehicle icons — needed by BOTH the driver SymbolLayer below
            AND the peers SymbolLayer further down. Mounting once at the map
            root ensures the icon is available as soon as the driver marker
            renders (peers GeoJSON may be empty at the moment of first
            render). */}
        <MapboxGL.Images
          images={{
            'marker-triciclo': vehicleMarkerImages.triciclo,
            'marker-moto': vehicleMarkerImages.moto,
            'marker-auto': vehicleMarkerImages.auto,
            'marker-confort': vehicleMarkerImages.confort,
            'marker-mensajeria': vehicleMarkerImages.mensajeria,
            'marker-bicicleta': vehicleMarkerImages.bicicleta,
          }}
        />

        {driverLocation && renderedDriverCoord && (
          // BUG-marker-position-lag (2026-05-24): switched from MarkerView
          // (which forced re-mount on coord change → 1s teleports) to
          // ShapeSource + SymbolLayer + CircleLayer. The Mapbox-native
          // source updates without re-mount, and useAnimatedCoordinate
          // interpolates the coord at ~30 FPS so the marker slides
          // continuously between GPS samples — Uber/Bolt style.
          //
          // BUG-293 preserved: `effectiveDriverCoord` / `effectiveDriverHeading`
          // still prefer the route-polyline snap when available, so the marker
          // stays on-road and aligned with the visible street geometry.
          <>
            {/* Outer pulse ring (drawn first, sits below) */}
            <MapboxGL.ShapeSource
              id="driver-pulse-outer-src"
              shape={{
                type: 'Feature',
                geometry: {
                  type: 'Point',
                  coordinates: [renderedDriverCoord.longitude, renderedDriverCoord.latitude],
                },
                properties: {},
              }}
            >
              <MapboxGL.CircleLayer
                id="driver-pulse-outer-circle"
                style={{
                  circleRadius: outerPulseRadiusPx,
                  circleColor: MAP_COLORS.driver,
                  circleOpacity: 0.18 * outerPulseOpacityVal,
                  circlePitchAlignment: 'map',
                }}
              />
            </MapboxGL.ShapeSource>

            {/* Inner pulse ring */}
            <MapboxGL.ShapeSource
              id="driver-pulse-inner-src"
              shape={{
                type: 'Feature',
                geometry: {
                  type: 'Point',
                  coordinates: [renderedDriverCoord.longitude, renderedDriverCoord.latitude],
                },
                properties: {},
              }}
            >
              <MapboxGL.CircleLayer
                id="driver-pulse-inner-circle"
                style={{
                  circleRadius: innerPulseRadiusPx,
                  circleColor: MAP_COLORS.driver,
                  circleOpacity: 0.25,
                  circlePitchAlignment: 'map',
                }}
              />
            </MapboxGL.ShapeSource>

            {/* Vehicle icon (rotates with smoothed heading) when the type is
                known. BUG-vehicle-type-mismatch: when it's unknown (e.g. the
                driver has no verified vehicle yet, getVehicle → null) render a
                NEUTRAL puck instead of falling back to 'marker-auto', which
                mislabeled motos/triciclos as a car. */}
            {vehicleType ? (
              <MapboxGL.ShapeSource
                id="driver-marker-src"
                shape={{
                  type: 'Feature',
                  geometry: {
                    type: 'Point',
                    coordinates: [renderedDriverCoord.longitude, renderedDriverCoord.latitude],
                  },
                  properties: {
                    icon: `marker-${vehicleType}`,
                    heading:
                      NON_ROTATING_MARKERS.has(vehicleType)
                        ? 0
                        : (effectiveDriverHeading + vehicleMarkerRotationOffset(vehicleType)) % 360,
                  },
                }}
              >
                <MapboxGL.SymbolLayer
                  id="driver-marker-icon"
                  style={{
                    iconImage: ['get', 'icon'],
                    // 0.85 = comparable to MARKER.driver.size = 45 (PR #185 1.5×
                    // sizing). Tune on-device against nearby vehicles (iconSize
                    // 0.55) — active driver should pop slightly larger.
                    iconSize: 0.85,
                    iconAllowOverlap: true,
                    iconAnchor: 'center',
                    iconRotate: ['get', 'heading'],
                    // BUG-marker-bearing-doubling (2026-05-24): without these,
                    // the icon rotates in VIEWPORT space (Mapbox default for
                    // SymbolLayer). When the camera bearing also follows the
                    // driver heading (Uber 3D mode below), both rotations
                    // compound visually → the nose ends up offset by ~heading°
                    // from the actual direction of travel. Anchoring to 'map'
                    // makes iconRotate represent the compass bearing so the
                    // visual rotation cancels camera rotation correctly.
                    // The nearby vehicles SymbolLayer below already does this.
                    iconRotationAlignment: 'map',
                    // Pitch-align to map so the icon lays flat on the road
                    // surface in 3D pitch=45 mode (Waze / Google Maps style).
                    iconPitchAlignment: 'map',
                  }}
                />
              </MapboxGL.ShapeSource>
            ) : (
              <MapboxGL.ShapeSource
                id="driver-marker-neutral-src"
                shape={{
                  type: 'Feature',
                  geometry: {
                    type: 'Point',
                    coordinates: [renderedDriverCoord.longitude, renderedDriverCoord.latitude],
                  },
                  properties: {},
                }}
              >
                <MapboxGL.CircleLayer
                  id="driver-marker-neutral-dot"
                  style={{
                    circleRadius: 9,
                    circleColor: MAP_COLORS.driver,
                    circleStrokeWidth: 3,
                    circleStrokeColor: '#FFFFFF',
                    circlePitchAlignment: 'map',
                  }}
                />
              </MapboxGL.ShapeSource>
            )}
          </>
        )}
        {/* 00341 waypoints: numbered StopMarker per passenger-added stop.
            Same component the client RideMapView uses so the driver sees the
            same visual language. Status drives the pulse on the first
            "current" one. The polyline (routeCoordinates) is already
            recalculated through the waypoints via fetchMultiStopRoute in
            useActiveTripMapData. */}
        {waypointLocations?.map((wp, idx) => {
          if (!isFiniteCoord(wp)) return null;
          const status = waypointStatuses?.[idx] ?? 'pending';
          return (
            <MapboxGL.PointAnnotation
              key={`waypoint-${idx}`}
              id={`waypoint-${idx}`}
              coordinate={toCoord(wp)}
            >
              <StopMarker
                index={idx + 1}
                status={status}
                size={36}
                mode="dark"
              />
            </MapboxGL.PointAnnotation>
          );
        })}

        {/* BUG-218: pickup marker rendered AFTER driver so when both
            overlap (driver at pickup), the green pickup stays visible on
            top instead of being hidden under the auto/triciclo icon.
            MarkerView z-order on Android follows JSX order. */}
        {isFiniteCoord(pickupLocation) && (
          <MapboxGL.MarkerView id="pickup" coordinate={toCoord(pickupLocation)} anchor={{ x: 0.5, y: 0.5 }}>
            <View style={{ width: MARKER.pickup.size, height: MARKER.pickup.size, alignItems: 'center', justifyContent: 'center' }}>
              <Animated.View
                style={{
                  position: 'absolute',
                  width: MARKER.pickup.size, height: MARKER.pickup.size,
                  borderRadius: MARKER.pickup.size / 2,
                  backgroundColor: MAP_COLORS.pickup,
                  transform: [{ scale: pickupPulseAnim }],
                  opacity: pickupPulseOpacity,
                }}
              />
              <View style={styles.pickupMarker}>
                <View style={styles.pickupInnerDot} />
              </View>
            </View>
          </MapboxGL.MarkerView>
        )}
        {heatmapGeoJSON && (
          <MapboxGL.ShapeSource id="heatmap" shape={heatmapGeoJSON}>
            <MapboxGL.CircleLayer
              id="heatmap-circles"
              style={{
                circleRadius: 45,
                circleColor: [
                  'interpolate', ['linear'], ['get', 'intensity'],
                  0.0, 'rgba(34, 197, 94, 0.12)',
                  0.4, 'rgba(234, 179, 8, 0.18)',
                  0.7, 'rgba(255, 77, 0, 0.22)',
                ],
                circleBlur: 0.6,
                circleStrokeWidth: 0,
              }}
            />
          </MapboxGL.ShapeSource>
        )}
        {/* Peer drivers — top-down vehicle icons rendered via SymbolLayer */}
        {peersGeoJSON && (
          <>
            <MapboxGL.ShapeSource id="peers" shape={peersGeoJSON}>
              <MapboxGL.SymbolLayer
                id="peers-layer"
                style={{
                  iconImage: ['get', 'icon'],
                  iconSize: 0.45,
                  // Cargo box marker (mensajería) stays at 0° — no inherent
                  // front. Everything else uses the raw heading. The triciclo
                  // PNG is NORTH-convention since BUG-295 (PR #186), so it
                  // doesn't need a per-vehicle compensation here.
                  iconRotate: [
                    'case',
                    ['==', ['get', 'icon'], 'marker-mensajeria'], 0,
                    ['get', 'heading'],
                  ],
                  iconAllowOverlap: true,
                  iconRotationAlignment: 'map',
                  iconPitchAlignment: 'map',
                }}
              />
            </MapboxGL.ShapeSource>
          </>
        )}
        {/* Demand hotspots — top 8 pulse markers */}
        {demandHotspots?.map((h) => (
          <MapboxGL.PointAnnotation
            key={`hotspot-${h.id}`}
            id={`hotspot-${h.id}`}
            coordinate={[h.lng, h.lat]}
          >
            <HotspotPulseMarker
              intensity={h.intensity}
              label={h.live_rides_count > 0 ? String(h.live_rides_count) : undefined}
            />
          </MapboxGL.PointAnnotation>
        ))}
        {/* Popular pickup/dropoff clusters — N5. Static pins, only
            rendered when the home screen toggles them on. Different
            visual contract from demand hotspots: these are stable
            historical clusters, not live signals. */}
        {popularLocations?.map((loc) => (
          <MapboxGL.PointAnnotation
            key={`popular-${loc.id}`}
            id={`popular-${loc.id}`}
            coordinate={[loc.longitude, loc.latitude]}
          >
            <PopularLocationPin type={loc.type} count={loc.ride_count} />
          </MapboxGL.PointAnnotation>
        ))}
      </MapboxGL.MapView>
      {/* During a trip the loading cover names the confirmed step, above the sheet.
          The idle map keeps its existing grid while the style loads. */}
      {isTripMap
        ? <TripMapLoading status={rideStatus!} ready={mapRendered} topInset={cameraPadding.paddingTop} bottomInset={cameraPadding.paddingBottom} />
        : !mapRendered && <MapFallbackGrid absolute />}
      {!followMode && driverLocation && (
        <Pressable
          onPress={onRecenter}
          style={{
            position: 'absolute',
            // Driver home passes recenterBottom so the button floats above
            // the bottom sheet (bottom-right) and never overlaps the
            // "En Línea" header pill. Other callers keep the top-right spot.
            ...(isTripMap
              ? { bottom: sheetHeight + 12 }
              : recenterBottom != null
                ? { bottom: recenterBottom }
                : { top: insets.top + 12 }),
            right: 12,
            width: 44,
            height: 44,
            borderRadius: 22,
            backgroundColor: MAP_COLORS.driverSelf,
            alignItems: 'center',
            justifyContent: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.3,
            shadowRadius: 4,
            elevation: 4,
          }}
          accessibilityRole="button"
          accessibilityLabel={t('map.recenter', { defaultValue: 'Recentrar' })}
        >
          <Ionicons name="navigate" size={20} color="#fff" />
        </Pressable>
      )}
    </View>
  );
}

// ── Styles ──────────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  pickupMarker: {
    width: MARKER.pickup.size, height: MARKER.pickup.size, borderRadius: MARKER.pickup.size / 2,
    backgroundColor: MAP_COLORS.pickup, borderWidth: 3, borderColor: 'white',
    shadowColor: MAP_COLORS.pickup, shadowOpacity: 0.35, shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 }, elevation: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  pickupInnerDot: {
    width: MARKER.pickup.innerDot, height: MARKER.pickup.innerDot,
    borderRadius: MARKER.pickup.innerDot / 2, backgroundColor: 'white',
  },
  dropoffMarker: {
    width: MARKER.dropoff.size, height: MARKER.dropoff.size, borderRadius: MARKER.dropoff.size / 2,
    backgroundColor: MAP_COLORS.dropoff, borderWidth: 3, borderColor: 'white',
    shadowColor: MAP_COLORS.dropoff, shadowOpacity: 0.35, shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 }, elevation: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  dropoffInnerDot: {
    width: MARKER.dropoff.innerDot, height: MARKER.dropoff.innerDot,
    borderRadius: MARKER.dropoff.innerDot / 2, backgroundColor: 'white',
  },
  dropoffTail: {
    width: 0, height: 0,
    borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 8,
    borderLeftColor: 'transparent', borderRightColor: 'transparent',
    borderTopColor: MAP_COLORS.dropoff, marginTop: -1,
  },
  riderMarker: {
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: MAP_COLORS.driver, borderWidth: 3, borderColor: 'white',
    shadowColor: MAP_COLORS.driver, shadowOpacity: 0.35, shadowRadius: 8, elevation: 6,
  },
  driverMarkerContainer: {
    width: 64, height: 64, alignItems: 'center', justifyContent: 'center',
  },
  driverRing: {
    position: 'absolute', width: 60, height: 60, borderRadius: 30,
    backgroundColor: 'rgba(255,77,0,0.15)',
  },
  driverDot: {
    width: 22, height: 22, borderRadius: 11,
    backgroundColor: MAP_COLORS.driverSelf, borderWidth: 3, borderColor: 'white',
    shadowColor: MAP_COLORS.driverSelf, shadowOpacity: 0.6, shadowRadius: 8, elevation: 6,
  },
  vehicleIconContainer: {
    // BUG-218: transparent — show only the vehicle icon (no white circle, no
    // orange border). A drop shadow keeps the icon legible on light streets.
    width: MARKER.driver.size, height: MARKER.driver.size,
    backgroundColor: 'transparent', alignItems: 'center', justifyContent: 'center',
  },
  vehicleIcon: {
    width: MARKER.driver.size, height: MARKER.driver.size,
    // Native shadow so the icon contrasts against any tile color
    shadowColor: '#000', shadowOpacity: 0.45, shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 }, elevation: 6,
  },
  recenterBtn: {
    position: 'absolute', bottom: 16, right: 16,
    width: 40, height: 40, borderRadius: 20,
    backgroundColor: 'rgba(30,30,30,0.85)', alignItems: 'center', justifyContent: 'center',
    shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 6, elevation: 6,
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)',
  },
});

// ── Web fallback styles (last resort if mapbox-gl not available) ─────────────
const webFallbackStyles = StyleSheet.create({
  container: { position: 'relative', overflow: 'hidden', backgroundColor: '#0d0d1a' },
  gradientBase: { ...StyleSheet.absoluteFillObject, backgroundColor: '#0d0d1a' },
  gradientOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: '#1a1a2e', opacity: 0.4 },
  gridContainer: { ...StyleSheet.absoluteFillObject },
  gridLineH: {
    position: 'absolute', left: 0, right: 0,
    height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.04)',
  },
  gridLineV: {
    position: 'absolute', top: 0, bottom: 0,
    width: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.04)',
  },
  diagonalLine: {
    position: 'absolute', top: '20%' as any, left: '10%' as any, width: '80%' as any,
    height: StyleSheet.hairlineWidth, backgroundColor: 'rgba(255,255,255,0.03)',
    transform: [{ rotate: '-25deg' }],
  },
  cityWatermark: {
    position: 'absolute', top: '40%' as any, left: 0, right: 0, alignItems: 'center',
  },
  cityText: {
    fontFamily: 'Inter', fontSize: 48, fontWeight: '800',
    color: 'rgba(255,255,255,0.035)', letterSpacing: 16,
  },
  glowOrange: {
    position: 'absolute', top: '25%' as any, right: '15%' as any,
    width: 120, height: 90, borderRadius: 50, backgroundColor: 'rgba(255,77,0,0.06)',
  },
  glowOrange2: {
    position: 'absolute', bottom: '35%' as any, left: '20%' as any,
    width: 80, height: 60, borderRadius: 30, backgroundColor: 'rgba(255,77,0,0.04)',
  },
});

export const RideMapView = forwardRef(RideMapViewInner);
