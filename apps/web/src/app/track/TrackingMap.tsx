'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {
  fetchRoute,
  fetchMultiStopRoute,
  distanceToPolyline,
  haversineDistance,
  MAP_COLORS,
  MARKER,
  ROUTE,
  driverMarkerLook,
} from '@tricigo/utils';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import {
  addDriverGlow,
  driverMarkerImageUrl,
  glowingVehiclePx,
  removeDriverGlow,
  setDriverGlowPosition,
} from '@/lib/driverMarkerGlow';
import { useTranslation } from '@tricigo/i18n/web';
import { MapUnavailable } from '@/components/MapUnavailable';
import { createWebMap } from '@/lib/createWebMap';
import { keepCornerUnderSiteTop } from '@/lib/siteTopCorner';
import { followPageAppearance, pageMapStyle, type MapAppearance } from '@/lib/mapAppearance';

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
  nearbyVehicles?: Array<{ latitude: number; longitude: number; heading?: number | null; vehicle_type?: string }>;
  /** Intermediate stops in visit order (pickup → waypoints → dropoff).
   *  `departed_at` is used during the live phase to thread the route only
   *  through stops the driver still has to visit. */
  waypoints?: Array<{ latitude: number; longitude: number; sort_order?: number; arrived_at?: string | null; departed_at?: string | null }>;
  /**
   * BUG-279-web: ride status. When 'in_progress' or 'arrived_at_destination'
   * the polyline is fetched LIVE from the driver's current position to the
   * dropoff (refetched when the driver deviates >50 m from the previous
   * polyline). Without this prop, the route stays glued to the original
   * pickup→dropoff path even if the driver takes a different street.
   */
  rideStatus?: string | null;
  /**
   * The line the driver really drove (an ended ride's GPS trail, already cut and
   * framed by buildRideDetailRoute). With two points or more it is drawn instead
   * of the planned route; without, the map asks for the planned route as before.
   */
  trail?: ReadonlyArray<{ latitude: number; longitude: number }> | null;
  className?: string;
  style?: React.CSSProperties;
}

/* ── Marker HTML builders ── */

function createPickupMarkerEl(): HTMLDivElement {
  const el = document.createElement('div');
  const s = MARKER.pickup.size;
  const d = MARKER.pickup.innerDot;
  el.innerHTML = `
    <div style="position:relative;width:${s}px;height:${s}px;">
      <div style="position:absolute;inset:0;border-radius:50%;background:${MAP_COLORS.pickup};opacity:0.3;animation:pulse-green 2s ease-out infinite;"></div>
      <div style="position:relative;width:${s}px;height:${s}px;border-radius:50%;background:${MAP_COLORS.pickup};border:3px solid white;box-shadow:${MARKER.pickup.shadow};display:flex;align-items:center;justify-content:center;">
        <div style="width:${d}px;height:${d}px;border-radius:50%;background:white;"></div>
      </div>
    </div>`;
  return el;
}

function createDropoffMarkerEl(): HTMLDivElement {
  // BUG-281 — branded TriciGo dropoff pin.
  // Loads /markers/dropoff-pin.png (white silhouette on transparent bg),
  // recolors to brand orange via CSS filter, adds a drop-shadow for depth.
  // The asset is already a location-pin shape so it sits naturally at the
  // GPS coordinate when the Mapbox marker is anchored 'bottom'.
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="width:44px;height:44px;animation:drop-in 0.4s ease-out both;">
      <img
        src="/markers/dropoff-pin.png"
        alt="Destino"
        style="display:block;width:44px;height:44px;object-fit:contain;
          /* Tint the white silhouette to brand orange (#FF4D00).
             Generated via https://codepen.io/sosuke/pen/Pjoqqp */
          filter: brightness(0) saturate(100%) invert(46%) sepia(89%) saturate(2613%) hue-rotate(2deg) brightness(102%) contrast(105%) drop-shadow(0 2px 4px rgba(0,0,0,0.3));"
      />
    </div>`;
  return el;
}

function createDriverMarkerEl(vehicleType?: string): HTMLDivElement {
  const el = document.createElement('div');
  // The Moto Deportiva: the moto alone, no circle, no pulse. Its glow is a
  // map layer under the labels (see syncDriverGlow below).
  if (vehicleType && driverMarkerLook(vehicleType).glow) {
    const px = glowingVehiclePx(vehicleType);
    el.innerHTML = `<img src="${driverMarkerImageUrl(vehicleType)}" style="display:block;width:${px}px;height:${px}px;object-fit:contain;" alt="" />`;
    return el;
  }
  const s = MARKER.driver.size;
  const r = MARKER.driver.ringSize;
  const vehicleImg = vehicleType
    ? `<img src="/images/vehicles/markers/${vehicleType}@2x.png" style="width:28px;height:28px;object-fit:contain;" alt="" />`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L19 21L12 17L5 21L12 2Z"/></svg>`;
  el.innerHTML = `
    <div style="position:relative;width:${r}px;height:${r}px;display:flex;align-items:center;justify-content:center;">
      <div style="position:absolute;inset:0;border-radius:50%;background:${MAP_COLORS.driver};opacity:0.15;animation:pulse-driver 2s ease-out infinite;"></div>
      <div style="width:${s}px;height:${s}px;border-radius:50%;background:${MAP_COLORS.driverContainer};border:2px solid ${MAP_COLORS.driver};box-shadow:${MARKER.driver.shadow};display:flex;align-items:center;justify-content:center;overflow:hidden;">
        ${vehicleImg}
      </div>
    </div>`;
  return el;
}

const PULSE_STYLES = `
  @keyframes pulse-green {
    0% { transform: scale(1); opacity: 0.6; }
    70% { transform: scale(2.5); opacity: 0; }
    100% { transform: scale(1); opacity: 0; }
  }
  @keyframes pulse-driver {
    0% { transform: scale(1); opacity: 0.5; }
    70% { transform: scale(2); opacity: 0; }
    100% { transform: scale(1); opacity: 0; }
  }
  @keyframes drop-in {
    0% { transform: scale(0.3); opacity: 0; }
    60% { transform: scale(1.05); }
    100% { transform: scale(1); opacity: 1; }
  }
  @media (prefers-reduced-motion: reduce) {
    @keyframes pulse-green { 0%, 100% { transform: scale(1); opacity: 0.3; } }
    @keyframes pulse-driver { 0%, 100% { transform: scale(1); opacity: 0.15; } }
    @keyframes drop-in { 0%, 100% { transform: scale(1); opacity: 1; } }
  }
`;

export default function TrackingMap({
  pickupLat,
  pickupLng,
  dropoffLat,
  dropoffLng,
  driverLat,
  driverLng,
  driverHeading,
  vehicleType,
  nearbyVehicles,
  waypoints,
  rideStatus,
  trail,
  className,
  style: styleProp,
}: TrackingMapProps) {
  const { t } = useTranslation('web');
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const pickupMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const dropoffMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const driverMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const vehicleMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const waypointMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  // The routes are drawn through it: a change of theme drops the sources for a
  // moment, and a route that arrives or ends then must not be lost.
  const appearanceRef = useRef<MapAppearance | null>(null);
  // Goes up when a new theme's style is on the map, without the glow.
  const [styleVersion, setStyleVersion] = useState(0);

  // BUG-279-web: cache the current polyline so the live-route effect can
  // measure how far the driver has deviated from it.
  const currentRouteRef = useRef<Array<{ latitude: number; longitude: number }> | null>(null);
  const lastLiveFetchAtRef = useRef(0);
  const liveFetchInFlightRef = useRef(false);
  // Tracks the stop list the live route was last threaded through, so a
  // newly added/removed stop forces an immediate re-thread (see live effect).
  const liveWpKeyRef = useRef('');

  // Driver→pickup approach polyline (accepted / driver_en_route). Same
  // deviation+throttle bookkeeping as the live driver→dropoff effect.
  const approachRouteRef = useRef<Array<{ latitude: number; longitude: number }> | null>(null);
  const lastApproachFetchAtRef = useRef(0);
  const approachFetchInFlightRef = useRef(false);

  // Validate coordinates to prevent Mapbox NaN crash
  // Must be real numbers, not NaN, not 0, and within plausible lat/lng ranges
  const isValidCoord = (v: number) => typeof v === 'number' && isFinite(v) && v !== 0;
  const hasValidCoords = isValidCoord(pickupLat) && isValidCoord(pickupLng) &&
    isValidCoord(dropoffLat) && isValidCoord(dropoffLng);

  /* ── Initialize map ── */
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current || !hasValidCoords || mapUnavailable) return;

    // Ensure container has dimensions before initializing Mapbox
    const container = mapContainerRef.current;
    const { clientWidth, clientHeight } = container;
    if (clientWidth === 0 || clientHeight === 0) return;

    const created = createWebMap({
      container,
      style: pageMapStyle(),
      center: [pickupLng, pickupLat],
      zoom: 13,
    }, () => setMapUnavailable(true), (error) => {
      console.error('[TrackingMap] Mapbox runtime error:', error.message);
    });
    if (!created) return;
    const { map, stopWatching } = created;

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');

    map.on('load', () => {
      setMapReady(true);

      // Add route source (empty initially)
      map.addSource('route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      // Route shadow
      map.addLayer({
        id: 'route-shadow',
        type: 'line',
        source: 'route',
        paint: {
          'line-color': ROUTE.shadow.color,
          'line-width': ROUTE.shadow.width,
          'line-opacity': ROUTE.shadow.opacity,
          'line-blur': ROUTE.shadow.blur,
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });

      // Route line — blue premium
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        paint: {
          'line-color': ROUTE.main.color,
          'line-width': ROUTE.main.width,
          'line-opacity': ROUTE.main.opacity,
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });

      // Approach route source — the driver's path TO the pickup, drawn only
      // during accepted/driver_en_route (parity con el polyline conductor→
      // recogida del cliente nativo). Dashed grey so it reads as secondary
      // to the main blue trip route.
      map.addSource('approach-route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      map.addLayer({
        id: 'approach-route-line',
        type: 'line',
        source: 'approach-route',
        paint: {
          'line-color': '#6B7280',
          'line-width': 3.5,
          'line-opacity': 0.75,
          'line-dasharray': [1.5, 1.5],
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });
    });

    // The glow is not one of ownSources: those come back on top of the style,
    // and it goes under the street names. Its own effect adds it again.
    const appearance = followPageAppearance(map, {
      ownSources: ['route', 'approach-route'],
      onStyleChanged: () => setStyleVersion((v) => v + 1),
    });
    appearanceRef.current = appearance;
    mapRef.current = map;

    // TG-8 sweep: track.css places the corner on the tracking pages (.track-map-hero); a map in
    // a page's flow (/rides/[id]) scrolls under the sticky header and its corner follows it.
    const stopCorner = container.closest('.track-map-hero') ? () => {} : keepCornerUnderSiteTop(map);

    return () => {
      stopWatching();
      stopCorner();
      appearance.stop();
      appearanceRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasValidCoords, mapUnavailable]);

  /* ── Pickup marker ── */
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (pickupMarkerRef.current) { pickupMarkerRef.current.remove(); pickupMarkerRef.current = null; }

    pickupMarkerRef.current = new mapboxgl.Marker({ element: createPickupMarkerEl(), anchor: 'center' })
      .setLngLat([pickupLng, pickupLat])
      .addTo(mapRef.current);
  }, [pickupLat, pickupLng, mapReady]);

  /* ── Dropoff marker ── */
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (dropoffMarkerRef.current) { dropoffMarkerRef.current.remove(); dropoffMarkerRef.current = null; }

    dropoffMarkerRef.current = new mapboxgl.Marker({ element: createDropoffMarkerEl(), anchor: 'bottom' })
      .setLngLat([dropoffLng, dropoffLat])
      .addTo(mapRef.current);
  }, [dropoffLat, dropoffLng, mapReady]);

  /* ── Driver marker — smooth glide between poll samples ──
     The share page polls the driver position every ~3 s. Teleporting
     the marker each poll looks jerky; instead we lerp position +
     heading over ANIM_MS so the car glides (Uber feel). Linear easing
     on purpose: a vehicle between two GPS fixes travels at ~constant
     speed — ease-out would fake a brake every 3 s. Each new sample
     restarts the glide from the marker's current mid-glide position,
     so movement chains seamlessly. */
  const driverAnimRef = useRef<number | null>(null);
  const hasDriverGlow = !!vehicleType && driverMarkerLook(vehicleType).glow;

  // Moto Deportiva glow (TG-66): a symbol layer before the style's lowest
  // label layer, so it sits under the street names and under the route
  // (added on top of the style). The layer waits for its PNG; until then
  // only the moto shows. Any other marker type takes it off. A new theme's
  // style starts without the source, the layer and the PNG: they are added
  // again, where the moto is now (a driver who waits sends no new position).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (!hasDriverGlow || !vehicleType) {
      removeDriverGlow(map);
      return;
    }
    const cancel = addDriverGlow(map, vehicleType);
    const marker = driverMarkerRef.current;
    if (marker) {
      const { lng, lat } = marker.getLngLat();
      setDriverGlowPosition(map, { lng, lat, rotation: marker.getRotation() });
    }
    return cancel;
  }, [mapReady, hasDriverGlow, vehicleType, styleVersion]);

  // The DOM marker's position and rotation, set on the same animation frame.
  const syncDriverGlow = useCallback((position: { lng: number; lat: number; rotation: number } | null) => {
    if (!hasDriverGlow || !mapRef.current) return;
    setDriverGlowPosition(mapRef.current, position);
  }, [hasDriverGlow]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;

    if (driverLat == null || driverLng == null) {
      if (driverMarkerRef.current) { driverMarkerRef.current.remove(); driverMarkerRef.current = null; }
      syncDriverGlow(null);
      return;
    }

    const targetLng = driverLng;
    const targetLat = driverLat;
    const targetRot = driverHeading ?? 0;

    // First sample — place the marker instantly, nothing to glide from.
    if (!driverMarkerRef.current) {
      driverMarkerRef.current = new mapboxgl.Marker({
        element: createDriverMarkerEl(vehicleType),
        anchor: 'center',
        rotation: targetRot,
        rotationAlignment: 'map',
      })
        .setLngLat([targetLng, targetLat])
        .addTo(mapRef.current);
      syncDriverGlow({ lng: targetLng, lat: targetLat, rotation: targetRot });
      return;
    }

    const marker = driverMarkerRef.current;

    // Respect reduced-motion — snap instead of gliding.
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      marker.setLngLat([targetLng, targetLat]);
      if (driverHeading != null) marker.setRotation(targetRot);
      syncDriverGlow({ lng: targetLng, lat: targetLat, rotation: marker.getRotation() });
      return;
    }

    const start = marker.getLngLat();
    const fromLng = start.lng;
    const fromLat = start.lat;
    const fromRot = marker.getRotation();
    // Shortest-path rotation delta (handles the 359°→1° wrap).
    let rotDelta = targetRot - fromRot;
    if (rotDelta > 180) rotDelta -= 360;
    if (rotDelta < -180) rotDelta += 360;

    const ANIM_MS = 2500;
    const t0 = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ANIM_MS);
      const lng = fromLng + (targetLng - fromLng) * t;
      const lat = fromLat + (targetLat - fromLat) * t;
      marker.setLngLat([lng, lat]);
      if (driverHeading != null) marker.setRotation(fromRot + rotDelta * t);
      syncDriverGlow({ lng, lat, rotation: marker.getRotation() });
      driverAnimRef.current = t < 1 ? requestAnimationFrame(step) : null;
    };
    driverAnimRef.current = requestAnimationFrame(step);

    return () => {
      if (driverAnimRef.current != null) {
        cancelAnimationFrame(driverAnimRef.current);
        driverAnimRef.current = null;
      }
    };
  }, [driverLat, driverLng, driverHeading, mapReady, syncDriverGlow]);

  /* ── Fetch and draw STATIC route (pickup → dropoff, used pre-trip) ── */
  // Stable dep key for waypoints so reference changes don't re-fetch.
  const waypointsKey = waypoints
    ?.map((w) => `${w.latitude},${w.longitude}`)
    .join('|') ?? '';

  // BUG-279-web: only the static route runs in the pre-trip phases. Once
  // the trip starts (in_progress / arrived_at_destination) the LIVE route
  // effect below takes over and the static effect is a no-op.
  const isLivePhase = rideStatus === 'in_progress' || rideStatus === 'arrived_at_destination';

  // The real trail, when there is one to draw (two finite points at least).
  const drivenTrail = (trail ?? []).filter(
    (p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude),
  );
  const hasTrail = drivenTrail.length >= 2;
  const trailKey = hasTrail ? drivenTrail.map((p) => `${p.latitude},${p.longitude}`).join('|') : '';

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (isLivePhase) return; // live effect handles the polyline now

    // An ended ride with its GPS trail: draw what was driven, not a planned route.
    if (hasTrail) {
      currentRouteRef.current = drivenTrail.map((p) => ({ latitude: p.latitude, longitude: p.longitude }));
      appearanceRef.current?.setSourceData('route', {
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: drivenTrail.map((p) => [p.longitude, p.latitude] as [number, number]) },
      });
      return;
    }

    let cancelled = false;

    (async () => {
      const sortedStops = (waypoints ?? [])
        .filter((w) => typeof w.latitude === 'number' && typeof w.longitude === 'number')
        .slice()
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

      let result: { coordinates: [number, number][]; distance_m: number; duration_s: number } | null = null;
      if (sortedStops.length > 0) {
        // Multi-stop: pickup → waypoint[0] → ... → dropoff
        const points = [
          { lat: pickupLat, lng: pickupLng },
          ...sortedStops.map((w) => ({ lat: w.latitude, lng: w.longitude })),
          { lat: dropoffLat, lng: dropoffLng },
        ];
        result = await fetchMultiStopRoute(points);
      } else {
        result = await fetchRoute(
          { lat: pickupLat, lng: pickupLng },
          { lat: dropoffLat, lng: dropoffLng },
        );
      }

      if (cancelled) return;
      const appearance = appearanceRef.current;
      if (!appearance) return;

      if (result && result.coordinates.length > 1) {
        // coordinates are [lat, lng] — convert to [lng, lat] for Mapbox GL
        const coords = result.coordinates.map(([lat, lng]) => [lng, lat] as [number, number]);
        currentRouteRef.current = result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
        appearance.setSourceData('route', {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: coords },
        });
      } else {
        // Fallback: straight line through pickup → waypoints → dropoff
        const fallback: [number, number][] = [
          [pickupLng, pickupLat],
          ...sortedStops.map((w) => [w.longitude, w.latitude] as [number, number]),
          [dropoffLng, dropoffLat],
        ];
        currentRouteRef.current = null;
        appearance.setSourceData('route', {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: fallback },
        });
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupLat, pickupLng, dropoffLat, dropoffLng, mapReady, waypointsKey, isLivePhase, trailKey]);

  /* ── BUG-279-web: LIVE route during in_progress/arrived_at_destination ──
     Refetches OSRM whenever the driver deviates >50 m from the cached
     polyline OR every 5 s minimum. Mirrors the mobile useLiveDriverRoute
     hook. The polyline now follows the driver's real path instead of
     staying glued to the original pickup→dropoff line. */
  useEffect(() => {
    if (!mapRef.current || !mapReady || !isLivePhase) return;
    if (typeof driverLat !== 'number' || typeof driverLng !== 'number') return;
    if (typeof dropoffLat !== 'number' || typeof dropoffLng !== 'number') return;

    // When the rider adds/removes a stop, re-thread the live route now (the
    // driver may still be on the old polyline, so deviation alone wouldn't
    // trigger a refetch).
    if (waypointsKey !== liveWpKeyRef.current) {
      liveWpKeyRef.current = waypointsKey;
      currentRouteRef.current = null;
      lastLiveFetchAtRef.current = 0;
    }

    // Skip when driver is essentially at the dropoff
    const distToDropoff = haversineDistance(
      { latitude: driverLat, longitude: driverLng },
      { latitude: dropoffLat, longitude: dropoffLng },
    );
    if (distToDropoff < 50) return;

    // In-flight guard
    if (liveFetchInFlightRef.current) return;

    const now = Date.now();
    const sinceLastFetch = now - lastLiveFetchAtRef.current;
    const isFirstLiveFetch = lastLiveFetchAtRef.current === 0;
    const cached = currentRouteRef.current;

    // Decide whether to fetch
    let shouldFetch = false;
    if (isFirstLiveFetch) {
      shouldFetch = true;
    } else if (cached && cached.length >= 2) {
      const offRouteM = distanceToPolyline({ latitude: driverLat, longitude: driverLng }, cached);
      if (offRouteM > 50 && sinceLastFetch >= 5_000) shouldFetch = true;
    } else if (sinceLastFetch >= 5_000) {
      shouldFetch = true;
    }
    if (!shouldFetch) return;

    let cancelled = false;
    liveFetchInFlightRef.current = true;

    // Thread the live route through stops the driver still has to visit so a
    // newly added stop is actually drawn (pickup→stops was only in the static
    // pre-trip effect, which is a no-op during the live phase).
    const pendingStops = (waypoints ?? [])
      .filter((w) => !w.departed_at && typeof w.latitude === 'number' && typeof w.longitude === 'number')
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    (async () => {
      const result = pendingStops.length > 0
        ? await fetchMultiStopRoute([
            { lat: driverLat, lng: driverLng },
            ...pendingStops.map((w) => ({ lat: w.latitude, lng: w.longitude })),
            { lat: dropoffLat, lng: dropoffLng },
          ])
        : await fetchRoute(
            { lat: driverLat, lng: driverLng },
            { lat: dropoffLat, lng: dropoffLng },
          );

      if (cancelled) {
        liveFetchInFlightRef.current = false;
        return;
      }
      lastLiveFetchAtRef.current = Date.now();
      liveFetchInFlightRef.current = false;

      const appearance = appearanceRef.current;
      if (!appearance) return;

      if (result && result.coordinates.length > 1) {
        const coords = result.coordinates.map(([lat, lng]) => [lng, lat] as [number, number]);
        currentRouteRef.current = result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
        appearance.setSourceData('route', {
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: coords },
        });
      }
    })();

    return () => { cancelled = true; };
  }, [driverLat, driverLng, dropoffLat, dropoffLng, mapReady, isLivePhase, waypointsKey]);

  /* ── Driver→pickup APPROACH polyline (accepted / driver_en_route) ──
     Mirrors the mobile client showing the driver's path to the rider
     during the pre-trip phase. Refetches when the driver deviates >50 m
     from the cached approach line OR every 5 s. Cleared (empty source)
     once the phase ends so it never lingers behind the trip route. */
  const isApproachPhase = rideStatus === 'accepted' || rideStatus === 'driver_en_route';
  useEffect(() => {
    const appearance = appearanceRef.current;
    if (!appearance || !mapReady) return;

    // Clear the approach line outside the approach phase or without coords.
    if (!isApproachPhase || typeof driverLat !== 'number' || typeof driverLng !== 'number'
      || !isValidCoord(pickupLat) || !isValidCoord(pickupLng)) {
      appearance.setSourceData('approach-route', { type: 'FeatureCollection', features: [] });
      approachRouteRef.current = null;
      lastApproachFetchAtRef.current = 0;
      return;
    }

    // Skip when the driver is essentially at the pickup already.
    const distToPickup = haversineDistance(
      { latitude: driverLat, longitude: driverLng },
      { latitude: pickupLat, longitude: pickupLng },
    );
    if (distToPickup < 40) {
      appearance.setSourceData('approach-route', { type: 'FeatureCollection', features: [] });
      return;
    }

    if (approachFetchInFlightRef.current) return;

    const now = Date.now();
    const sinceLastFetch = now - lastApproachFetchAtRef.current;
    const isFirstFetch = lastApproachFetchAtRef.current === 0;
    const cached = approachRouteRef.current;

    let shouldFetch = false;
    if (isFirstFetch) {
      shouldFetch = true;
    } else if (cached && cached.length >= 2) {
      const offRouteM = distanceToPolyline({ latitude: driverLat, longitude: driverLng }, cached);
      if (offRouteM > 50 && sinceLastFetch >= 5_000) shouldFetch = true;
    } else if (sinceLastFetch >= 5_000) {
      shouldFetch = true;
    }
    if (!shouldFetch) return;

    let cancelled = false;
    approachFetchInFlightRef.current = true;

    (async () => {
      const result = await fetchRoute(
        { lat: driverLat, lng: driverLng },
        { lat: pickupLat, lng: pickupLng },
      );
      if (cancelled) { approachFetchInFlightRef.current = false; return; }
      lastApproachFetchAtRef.current = Date.now();
      approachFetchInFlightRef.current = false;

      if (!appearanceRef.current) return;

      if (result && result.coordinates.length > 1) {
        const coords = result.coordinates.map(([lat, lng]) => [lng, lat] as [number, number]);
        approachRouteRef.current = result.coordinates.map(([lat, lng]) => ({ latitude: lat, longitude: lng }));
        appearanceRef.current.setSourceData('approach-route', { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
      }
    })();

    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [driverLat, driverLng, pickupLat, pickupLng, mapReady, isApproachPhase]);

  /* ── Waypoint markers (orange rings with number) ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // Remove previous
    for (const m of waypointMarkersRef.current) m.remove();
    waypointMarkersRef.current = [];

    const sortedStops = (waypoints ?? [])
      .filter((w) => typeof w.latitude === 'number' && typeof w.longitude === 'number')
      .slice()
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));

    sortedStops.forEach((w, idx) => {
      const el = document.createElement('div');
      el.innerHTML = `
        <div style="position:relative;width:24px;height:24px;">
          <div style="position:absolute;inset:0;border-radius:50%;background:#FF4D00;opacity:0.25;"></div>
          <div style="position:relative;width:24px;height:24px;border-radius:50%;background:white;border:3px solid #FF4D00;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 6px rgba(0,0,0,0.25);">
            <span style="font-size:11px;font-weight:700;color:var(--primary-on-white, #b23600);line-height:1;">${idx + 1}</span>
          </div>
        </div>`;
      const marker = new mapboxgl.Marker({ element: el, anchor: 'center' })
        .setLngLat([w.longitude, w.latitude])
        .addTo(map);
      waypointMarkersRef.current.push(marker);
    });
  }, [waypointsKey, mapReady]);

  /* ── Fit bounds to show all markers ──
     BUG-286-web: previous deps included `driverLat, driverLng`, so every
     driver position update (~1 Hz from the polling) re-ran fitBounds and
     the user saw the camera snap out repeatedly during the ride. The
     mobile equivalent of this bug was BUG-286 — same fix here: only
     fit on first mount (or on a NEW ride identity), driver position
     never triggers a refit. The driver marker still moves in real time
     because of the separate marker effect; the camera just stays where
     the user (or the previous fit) left it. */
  const hasFittedRef = useRef(false);
  const lastFitRideKeyRef = useRef('');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const rideKey = `${pickupLat},${pickupLng}|${dropoffLat},${dropoffLng}|${trailKey}`;
    if (hasFittedRef.current && rideKey === lastFitRideKeyRef.current) return;

    try {
      const bounds = new mapboxgl.LngLatBounds();
      bounds.extend([pickupLng, pickupLat]);
      bounds.extend([dropoffLng, dropoffLat]);
      if (driverLat != null && driverLng != null) {
        bounds.extend([driverLng, driverLat]);
      }
      for (const w of waypoints ?? []) {
        if (typeof w.latitude === 'number' && typeof w.longitude === 'number') {
          bounds.extend([w.longitude, w.latitude]);
        }
      }
      for (const p of drivenTrail) bounds.extend([p.longitude, p.latitude]);
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: 800 });
      hasFittedRef.current = true;
      lastFitRideKeyRef.current = rideKey;
    } catch (err) {
      console.error('[TrackingMap] fitBounds failed:', err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupLat, pickupLng, dropoffLat, dropoffLng, mapReady, waypointsKey, trailKey]);

  // ── Nearby vehicle markers (green dots during search) ──
  // NOTE: this hook MUST stay above the early `if (!hasValidCoords) return` below.
  // Placing a hook after a conditional return violates the Rules of Hooks and
  // crashes the render the moment hasValidCoords toggles ("Rendered more hooks
  // than during the previous render"). See ride-flow audit #4.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    vehicleMarkersRef.current.forEach(m => m.remove());
    vehicleMarkersRef.current = [];

    if (!nearbyVehicles?.length) return;

    nearbyVehicles.forEach(v => {
      const el = document.createElement('div');
      el.style.cssText = 'width:12px;height:12px;background:#00C853;border-radius:50%;border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.3);';
      const marker = new mapboxgl.Marker({ element: el })
        .setLngLat([v.longitude, v.latitude])
        .addTo(mapRef.current!);
      vehicleMarkersRef.current.push(marker);
    });
  }, [nearbyVehicles, mapReady]);

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;

  if (!hasValidCoords && !mapUnavailable) {
    return (
      <div style={{
        width: '100%', height: styleProp?.height ?? 300, borderRadius: styleProp?.borderRadius ?? '0.75rem', background: 'var(--bg-light)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-tertiary)',
        ...styleProp,
      }}>
        {t('web.loading_map', { defaultValue: 'Cargando mapa...' })}
      </div>
    );
  }

  return (
    <>
      <style>{PULSE_STYLES}</style>
      <div
        key={mapUnavailable ? 'unavailable' : 'map'}
        ref={mapUnavailable ? null : mapContainerRef}
        style={{
          width: '100%',
          height: styleProp?.height ?? '100%',
          minHeight: 250,
          borderRadius: styleProp?.borderRadius ?? 0,
          overflow: 'hidden',
          ...styleProp,
        }}
        className={className ?? 'tracking-map-container'}
      >
        {mapUnavailable && <MapUnavailable message={t('map_unavailable.browser')} />}
      </div>
    </>
  );
}
