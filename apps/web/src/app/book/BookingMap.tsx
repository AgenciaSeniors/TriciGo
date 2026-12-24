'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { useTranslation } from '@tricigo/i18n/web';
import { HAVANA_CENTER, HAVANA_PRESETS, findNearestPreset, reverseGeocode, ROUTE } from '@tricigo/utils';
import { DEMO_MODE, getMapFallbackCoordLngLat } from '@/config/demo';
import { useShownAddress } from '@/lib/useShownAddress';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { MapUnavailable } from '@/components/MapUnavailable';
import { createWebMap } from '@/lib/createWebMap';
import { followPageAppearance, pageMapStyle, type MapAppearance } from '@/lib/mapAppearance';
import type { LocationPreset } from '@tricigo/utils';
import type { NearbyVehicle, ServiceTypeSlug } from '@tricigo/types';

mapboxgl.accessToken = MAPBOX_TOKEN;

type SelectionStep = 'pickup' | 'dropoff' | 'done';

export interface BookingMapProps {
  pickup: LocationPreset | null;
  dropoff: LocationPreset | null;
  /** The stops, in order: numbered on the map, and part of what it frames. */
  waypoints?: LocationPreset[];
  userLocation: { latitude: number; longitude: number } | null;
  onSetPickup: (loc: LocationPreset) => void;
  onSetDropoff: (loc: LocationPreset) => void;
  onRequestLocation: () => void;
  onConfirmLocation: (loc: LocationPreset) => void;
  onMapUnavailable?: () => void;
  locationLoading: boolean;
  locationError: string | null;
  selectionStep: SelectionStep;
  pickupAddress: string | null;
  dropoffAddress: string | null;
  centerAddress: string | null;
  centerAddressLoading: boolean;
  flyToTarget: { latitude: number; longitude: number } | null;
  routeCoords: [number, number][] | null;
  /** The route goes far from both ends (TG-89: round the bay): frame all of it. */
  routeGoesAround?: boolean;
  routeLoading: boolean;
  nearbyVehicles?: NearbyVehicle[];
  selectedServiceType?: ServiceTypeSlug;
  initialCenter?: { latitude: number; longitude: number };
  /** TG-126 (F25): the map center that `centerAddress` was looked up for (also
   *  when the lookup failed). Confirming waits until it is the settled center. */
  centerAddressPoint?: { latitude: number; longitude: number } | null;
  onMapCenterChange?: (center: { latitude: number; longitude: number }) => void;
  /** The rider moved the map by hand (a gesture, not a fly): pending GPS fills stop (review round 1, B07). */
  onUserMove?: () => void;
}

/** How long a nearby vehicle is at `icon-size` 1, in px. */
const VEHICLE_IMAGE_LENGTH = 80;

/** The vehicle images of the map. A new style starts without them. */
function addVehicleImages(map: mapboxgl.Map) {
  const images: [string, string][] = [
    ['vehicle-triciclo', '/images/vehicles/markers/triciclo@2x.png'],
    ['vehicle-moto', '/images/vehicles/markers/moto@2x.png'],
    ['vehicle-auto', '/images/vehicles/markers/auto@2x.png'],
    ['vehicle-confort', '/images/vehicles/markers/confort@2x.png'],
    ['vehicle-mensajeria', '/images/vehicles/markers/mensajeria@2x.png'],
    ['vehicle-bicicleta', '/images/vehicles/markers/bicicleta@2x.png'],
  ];
  images.forEach(([name, url]) => {
    if (!map.hasImage(name)) {
      // No size here: Mapbox takes an <img> at its width × height, and a marker is
      // as narrow as its vehicle (TG-8), so a square would stretch it.
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (!map.hasImage(name)) map.addImage(name, img, { pixelRatio: img.naturalHeight / VEHICLE_IMAGE_LENGTH });
      };
      img.src = url;
    }
  });
}

/* ── Marker HTML builders ── */

function createPickupMarkerEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="position:relative;width:28px;height:28px;">
      <div style="
        position:absolute;inset:0;border-radius:50%;
        background:rgba(34,197,94,0.3);
        animation:pulse-green 2s ease-out infinite;
      "></div>
      <div style="
        position:relative;width:28px;height:28px;border-radius:50%;
        background:#22c55e;border:3px solid white;
        box-shadow:0 2px 8px rgba(0,0,0,0.4);
        display:flex;align-items:center;justify-content:center;
      "><div style="width:8px;height:8px;border-radius:50%;background:white;"></div></div>
    </div>`;
  return el;
}

function createDropoffMarkerEl(): HTMLDivElement {
  // BUG-281 — branded TriciGo dropoff pin (parity with TrackingMap).
  // /markers/dropoff-pin.png is the white silhouette foreground of the
  // adaptive icon — tinted to brand orange via CSS filter so we keep a
  // single asset for both the dropoff confirmation flow and the live ride
  // tracking screen.
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="width:44px;height:44px;">
      <img
        src="/markers/dropoff-pin.png"
        alt="Destino"
        style="display:block;width:44px;height:44px;object-fit:contain;
          /* white → brand orange #FF4D00 (codepen.io/sosuke/pen/Pjoqqp generator) */
          filter: brightness(0) saturate(100%) invert(46%) sepia(89%) saturate(2613%) hue-rotate(2deg) brightness(102%) contrast(105%) drop-shadow(0 2px 4px rgba(0,0,0,0.3));"
      />
    </div>`;
  return el;
}

function createStopMarkerEl(number: number): HTMLDivElement {
  const el = document.createElement('div');
  Object.assign(el.style, {
    width: '26px', height: '26px', borderRadius: '50%', border: '3px solid white',
    background: '#b45309', color: 'white', fontSize: '12px', fontWeight: '800',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
  });
  el.textContent = String(number);
  return el;
}

function createUserLocationEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="position:relative;width:20px;height:20px;">
      <div style="
        position:absolute;inset:-6px;border-radius:50%;
        background:rgba(59,130,246,0.2);
        animation:pulse-blue 2s ease-out infinite;
      "></div>
      <div style="
        width:20px;height:20px;border-radius:50%;
        background:#3b82f6;border:3px solid white;
        box-shadow:0 2px 6px rgba(0,0,0,0.3);
      "></div>
    </div>`;
  return el;
}

const VEHICLE_IMAGES: Record<string, string> = {
  triciclo: '/images/vehicles/markers/triciclo@2x.png',
  moto: '/images/vehicles/markers/moto@2x.png',
  auto: '/images/vehicles/markers/auto@2x.png',
  confort: '/images/vehicles/markers/confort@2x.png',
  mensajeria: '/images/vehicles/markers/mensajeria@2x.png',
  bicicleta: '/images/vehicles/markers/bicicleta@2x.png',
};

// Cargo box marker (mensajería) has no inherent "front" — keep it upright
// instead of rotating with bearing.
const NON_ROTATING_MARKERS = new Set<string>(['mensajeria']);

function createVehicleMarkerEl(vehicleType: string, heading: number | null, etaSeconds?: number | null): HTMLDivElement {
  const el = document.createElement('div');
  Object.assign(el.style, {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    cursor: 'pointer',
    position: 'relative',
  });

  const imgSrc = VEHICLE_IMAGES[vehicleType] ?? VEHICLE_IMAGES.auto;
  const rotation = NON_ROTATING_MARKERS.has(vehicleType) ? 0 : (heading ?? 0);

  // Vehicle icon
  const icon = document.createElement('div');
  Object.assign(icon.style, {
    width: '40px',
    height: '40px',
    backgroundImage: `url(${imgSrc})`,
    backgroundSize: 'contain',
    backgroundRepeat: 'no-repeat',
    backgroundPosition: 'center',
    filter: 'drop-shadow(0 2px 4px rgba(0,0,0,0.4))',
    transform: `rotate(${rotation}deg)`,
    transition: 'transform 0.5s ease-out',
  });
  el.appendChild(icon);

  // ETA badge below icon
  if (etaSeconds != null && etaSeconds > 0) {
    const mins = Math.ceil(etaSeconds / 60);
    const badge = document.createElement('div');
    Object.assign(badge.style, {
      marginTop: '2px',
      padding: '1px 5px',
      borderRadius: '8px',
      background: '#1a1a2e',
      color: '#fff',
      fontSize: '10px',
      fontWeight: '700',
      whiteSpace: 'nowrap',
      textAlign: 'center',
      lineHeight: '14px',
      border: '1px solid rgba(255,255,255,0.3)',
      boxShadow: '0 1px 4px rgba(0,0,0,0.4)',
    });
    badge.textContent = `${mins} min`;
    el.appendChild(badge);
  }

  return el;
}


/* ── CSS animations ── */
const PULSE_STYLES = `
  @keyframes pulse-green {
    0% { transform: scale(1); opacity: 0.6; }
    70% { transform: scale(2.5); opacity: 0; }
    100% { transform: scale(1); opacity: 0; }
  }
  @keyframes pulse-blue {
    0% { transform: scale(1); opacity: 0.5; }
    70% { transform: scale(3); opacity: 0; }
    100% { transform: scale(1); opacity: 0; }
  }
  @keyframes pin-bounce {
    0% { transform: translate(-50%, -100%); }
    40% { transform: translate(-50%, -115%); }
    60% { transform: translate(-50%, -100%); }
    80% { transform: translate(-50%, -105%); }
    100% { transform: translate(-50%, -100%); }
  }
  @keyframes pin-shadow-bounce {
    0% { transform: translateX(-50%) scale(1); opacity: 0.3; }
    40% { transform: translateX(-50%) scale(0.6); opacity: 0.15; }
    60% { transform: translateX(-50%) scale(1); opacity: 0.3; }
    80% { transform: translateX(-50%) scale(0.85); opacity: 0.25; }
    100% { transform: translateX(-50%) scale(1); opacity: 0.3; }
  }
  @keyframes pulse-geo {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(1.5); }
  }
`;

const NO_STOPS: LocationPreset[] = [];

/** Two map centers are the same point up to floating-point roundoff. */
function samePoint(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): boolean {
  return Math.abs(a.latitude - b.latitude) < 1e-9 && Math.abs(a.longitude - b.longitude) < 1e-9;
}

/* ── Main component ── */
export default function BookingMap({
  pickup,
  dropoff,
  waypoints = NO_STOPS,
  userLocation,
  onSetPickup,
  onSetDropoff,
  onRequestLocation,
  onConfirmLocation,
  onMapUnavailable,
  locationLoading,
  locationError,
  selectionStep,
  pickupAddress,
  dropoffAddress,
  centerAddress,
  centerAddressLoading,
  flyToTarget,
  routeCoords,
  routeGoesAround = false,
  routeLoading,
  nearbyVehicles = [],
  selectedServiceType,
  initialCenter,
  onMapCenterChange,
  onUserMove,
  centerAddressPoint = null,
}: BookingMapProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const pickupMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const dropoffMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const stopMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const userLocMarkerRef = useRef<mapboxgl.Marker | null>(null);
  // vehicleMarkersRef removed — vehicles now use GeoJSON source + symbol layer
  const presetMarkersRef = useRef<mapboxgl.Marker[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const appearanceRef = useRef<MapAppearance | null>(null);
  // Goes up when the theme changed the map style: what changed while the style
  // downloaded is drawn again.
  const [styleVersion, setStyleVersion] = useState(0);
  const [bounceKey, setBounceKey] = useState(0);
  const [isMapMoving, setIsMapMoving] = useState(false);
  // TG-126 (F25): the center the map last settled on (load or move end).
  const [settledCenter, setSettledCenter] = useState<{ latitude: number; longitude: number } | null>(null);
  const onMapCenterChangeRef = useRef(onMapCenterChange);
  onMapCenterChangeRef.current = onMapCenterChange;
  const onUserMoveRef = useRef(onUserMove);
  onUserMoveRef.current = onUserMove;

  /* ── Initialize map ── */
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current || mapUnavailable) return;

    // When the page gives a starting point, use it. Otherwise the same fallback
    // the page uses (getMapFallbackLatLng): La Habana in production, the demo
    // city in demo mode. TG-126 (F25): the map used to start at the middle of
    // Cuba while the page described La Habana, so an untouched confirm sent a
    // point the text did not name.
    const center: [number, number] = initialCenter
      ? [initialCenter.longitude, initialCenter.latitude]
      : getMapFallbackCoordLngLat();
    const zoom = 13;

    const handleUnavailable = () => {
      setMapUnavailable(true);
      onMapUnavailable?.();
    };
    const created = createWebMap({
      container: mapContainerRef.current,
      style: pageMapStyle(),
      center,
      zoom,
      attributionControl: false,
      // Cuba bounds only in production. Demo mode disables the bound so
      // the map can pan to São Paulo / Rio / Brasília / etc. without
      // snapping back into the Cuban rectangle.
      maxBounds: DEMO_MODE ? undefined : [[-85.5, 19.5], [-73.5, 23.8]],
    }, handleUnavailable);
    if (!created) return;
    const { map, stopWatching } = created;

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');

    // TG-126 (F25): report the center the camera actually settled on, at load
    // too (maxBounds may have clamped the initial camera), not only after a move.
    // Review round 1 (B06): the camera is followed from the start, not from load,
    // and a center is published only once the camera is still.
    const cameraMoving = () => typeof map.isMoving === 'function' && map.isMoving();
    const onMoveStartTracking = (e?: { originalEvent?: unknown }) => {
      setIsMapMoving(true);
      if (e?.originalEvent) onUserMoveRef.current?.();
    };
    const onMoveEndTracking = () => {
      if (cameraMoving()) return;
      setIsMapMoving(false);
      setBounceKey((k) => k + 1);
    };
    map.on('movestart', onMoveStartTracking);
    map.on('moveend', onMoveEndTracking);

    const publishCenter = () => {
      if (cameraMoving()) return;
      const c = map.getCenter();
      const point = { latitude: c.lat, longitude: c.lng };
      setSettledCenter(point);
      onMapCenterChangeRef.current?.(point);
    };

    map.on('load', () => {
      setMapReady(true);
      publishCenter();

      // Add route source (empty initially)
      map.addSource('route', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      // Route shadow (premium style)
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

      // Route line (animated dash, Uber-style)
      map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route',
        paint: {
          'line-color': ROUTE.main.color,
          'line-width': ROUTE.main.width,
          'line-opacity': ROUTE.main.opacity,
          'line-dasharray': [0, 4, 3],
        },
        layout: { 'line-cap': 'round', 'line-join': 'round' },
      });

      // Animate dash offset (flowing route animation)
      let dashStep = 0;
      const dashArraySeq = [
        [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5],
        [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5],
        [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5],
        [0, 3, 3, 1], [0, 3.5, 3, 0.5],
      ];
      function animateDash() {
        // No layer for a moment while the theme changes the style.
        if (map.getLayer('route-line')) {
          dashStep = (dashStep + 1) % dashArraySeq.length;
          map.setPaintProperty('route-line', 'line-dasharray', dashArraySeq[dashStep]);
        }
        animFrameRef.current = requestAnimationFrame(animateDash);
      }
      animFrameRef.current = requestAnimationFrame(animateDash);

      // Preset location markers removed — always use reverse geocoding
    });

    map.on('moveend', publishCenter);

    appearanceRef.current = followPageAppearance(map, {
      ownSources: ['route', 'nearby-vehicles'],
      onStyleChanged: () => {
        addVehicleImages(map);
        setStyleVersion((v) => v + 1);
      },
    });
    mapRef.current = map;

    return () => {
      stopWatching();
      appearanceRef.current?.stop();
      appearanceRef.current = null;
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      map.remove();
      mapRef.current = null;
    };
    // initialCenter seeds the map once; later movement uses flyToTarget.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapUnavailable, onMapUnavailable]);

  /* ── Fly to target (for "Use my location" button) ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !flyToTarget) return;
    map.flyTo({ center: [flyToTarget.longitude, flyToTarget.latitude], zoom: 16, duration: 1000 });
  }, [flyToTarget, mapReady]);

  /* ── Confirm location from center pin ── */
  // TG-126 (F25): ready only when the map is loaded and still, and the address
  // shown was looked up for the point it settled on.
  const confirmReady = mapReady && !isMapMoving && !centerAddressLoading
    && !!settledCenter && !!centerAddressPoint && samePoint(settledCenter, centerAddressPoint);
  const handleConfirmCenter = useCallback(() => {
    const map = mapRef.current;
    if (!map || selectionStep === 'done' || !confirmReady || (typeof map.isMoving === 'function' && map.isMoving())) return;
    const c = map.getCenter();
    const center = { lat: c.lat, lng: c.lng };
    // The camera may have moved since the address was looked up: describe the
    // new point first instead of confirming it with the old text.
    if (!centerAddressPoint || !samePoint({ latitude: center.lat, longitude: center.lng }, centerAddressPoint)) {
      const point = { latitude: center.lat, longitude: center.lng };
      setSettledCenter(point);
      onMapCenterChangeRef.current?.(point);
      return;
    }
    const loc: LocationPreset = {
      label: centerAddress || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`,
      address: centerAddress || `${center.lat.toFixed(4)}, ${center.lng.toFixed(4)}`,
      latitude: center.lat,
      longitude: center.lng,
    };
    onConfirmLocation(loc);
  }, [selectionStep, centerAddress, onConfirmLocation, confirmReady, centerAddressPoint]);

  /* ── Pickup marker ── */
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (pickupMarkerRef.current) { pickupMarkerRef.current.remove(); pickupMarkerRef.current = null; }
    if (!pickup) return;

    pickupMarkerRef.current = new mapboxgl.Marker({ element: createPickupMarkerEl(), anchor: 'center' })
      .setLngLat([pickup.longitude, pickup.latitude])
      .addTo(mapRef.current);

    // Fly to pickup location when selected from autocomplete
    mapRef.current.flyTo({ center: [pickup.longitude, pickup.latitude], zoom: 16, duration: 1000 });
  }, [pickup, mapReady]);

  /* ── Dropoff marker ── */
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (dropoffMarkerRef.current) { dropoffMarkerRef.current.remove(); dropoffMarkerRef.current = null; }
    if (!dropoff) return;

    dropoffMarkerRef.current = new mapboxgl.Marker({ element: createDropoffMarkerEl(), anchor: 'bottom' })
      .setLngLat([dropoff.longitude, dropoff.latitude])
      .addTo(mapRef.current);

    // Fly to dropoff location when selected from autocomplete
    mapRef.current.flyTo({ center: [dropoff.longitude, dropoff.latitude], zoom: 16, duration: 1000 });
  }, [dropoff, mapReady]);

  /* ── Stop markers ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    stopMarkersRef.current = waypoints.map((stop, i) =>
      new mapboxgl.Marker({ element: createStopMarkerEl(i + 1), anchor: 'center' })
        .setLngLat([stop.longitude, stop.latitude])
        .addTo(map));
    return () => {
      for (const marker of stopMarkersRef.current) marker.remove();
      stopMarkersRef.current = [];
    };
  }, [waypoints, mapReady]);

  /* ── User location marker ── */
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (userLocMarkerRef.current) { userLocMarkerRef.current.remove(); userLocMarkerRef.current = null; }
    if (!userLocation) return;

    userLocMarkerRef.current = new mapboxgl.Marker({ element: createUserLocationEl(), anchor: 'center' })
      .setLngLat([userLocation.longitude, userLocation.latitude])
      .addTo(mapRef.current);
  }, [userLocation, mapReady]);

  /* ── Route line ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource('route') as mapboxgl.GeoJSONSource | undefined;
    if (!source) return;

    if (routeCoords && routeCoords.length > 1) {
      // routeCoords are [lat, lng] from OSRM — convert to [lng, lat] for Mapbox
      const coords = routeCoords.map(([lat, lng]) => [lng, lat] as [number, number]);
      source.setData({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: coords },
      });
    } else if (pickup && dropoff && !routeCoords) {
      // Fallback dashed line
      source.setData({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: [
            [pickup.longitude, pickup.latitude],
            ...waypoints.map((stop) => [stop.longitude, stop.latitude]),
            [dropoff.longitude, dropoff.latitude],
          ],
        },
      });
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [routeCoords, pickup, dropoff, waypoints, mapReady, styleVersion]);

  /* ── Fit bounds when both markers set ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !pickup || !dropoff) return;

    const bounds = new mapboxgl.LngLatBounds();
    bounds.extend([pickup.longitude, pickup.latitude]);
    for (const stop of waypoints) bounds.extend([stop.longitude, stop.latitude]);
    bounds.extend([dropoff.longitude, dropoff.latitude]);
    if (routeGoesAround) for (const [lat, lng] of routeCoords ?? []) bounds.extend([lng, lat]);
    map.fitBounds(bounds, { padding: 70, maxZoom: 15, duration: 800 });
    // Any other route stays where the ends framed it, as it is drawn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickup, dropoff, waypoints, mapReady, routeGoesAround]);

  /* ── Nearby vehicle markers (GeoJSON source + symbol layer for rock-solid positioning) ── */
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || appearanceRef.current?.isChanging()) return;

    // Initialize source + layer on first run
    if (!map.getSource('nearby-vehicles')) {
      map.addSource('nearby-vehicles', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      addVehicleImages(map);

      // Vehicle icon layer
      map.addLayer({
        id: 'nearby-vehicles-layer',
        type: 'symbol',
        source: 'nearby-vehicles',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 10, 0.3, 14, 0.45, 18, 0.55],
          // Cargo box marker (mensajería) stays at 0deg — no inherent front.
          'icon-rotate': ['case', ['==', ['get', 'icon'], 'vehicle-mensajeria'], 0, ['get', 'heading']],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
      });
    }

    // Update data
    const features = nearbyVehicles.map((v) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [v.longitude, v.latitude] },
      properties: {
        id: v.driver_profile_id,
        icon: `vehicle-${v.vehicle_type === 'auto' ? 'auto' : v.vehicle_type}`,
        heading: v.heading ?? 0,
        vehicle_type: v.vehicle_type,
      },
    }));

    const src = map.getSource('nearby-vehicles') as mapboxgl.GeoJSONSource | undefined;
    if (src) {
      src.setData({ type: 'FeatureCollection', features });
    }
  }, [nearbyVehicles, mapReady, styleVersion]);

  /* ── Preset click handler ── */
  const handlePresetClick = useCallback(
    (preset: LocationPreset) => {
      if (selectionStep === 'pickup') onSetPickup(preset);
      else if (selectionStep === 'dropoff') onSetDropoff(preset);
    },
    [selectionStep, onSetPickup, onSetDropoff],
  );

  const instructionKey =
    selectionStep === 'pickup' ? 'book.map_instruction_pickup'
    : selectionStep === 'dropoff' ? 'book.map_instruction_dropoff'
    : 'book.map_instruction_done';

  const instructionColor =
    selectionStep === 'pickup' ? '#22c55e'
    : selectionStep === 'dropoff' ? '#ef4444'
    : 'var(--primary)';

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;
  if (mapUnavailable) return <MapUnavailable message={t('book.map_unavailable_browser')} />;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <style>{PULSE_STYLES}</style>

      {/* Instruction banner */}
      <div
        style={{
          padding: '0.625rem 0.75rem',
          borderRadius: '0.5rem',
          background: '#1a1a2e',
          border: `1px solid ${instructionColor}`,
          fontSize: '0.8rem',
          fontWeight: 500,
          color: '#e5e5e5',
          textAlign: 'center',
        }}
      >
        {t(instructionKey)}
      </div>

      {/* Mapbox GL map */}
      <div style={{ position: 'relative' }}>
        <div
          ref={mapContainerRef}
          className="booking-map-canvas"
          style={{
            width: '100%',
            borderRadius: '0.75rem',
            overflow: 'hidden',
          }}
        />

        {/* Center pin — fixed CSS element, not a Mapbox marker */}
        {selectionStep !== 'done' && (
          <>
            <div
              key={bounceKey}
              style={{
                position: 'absolute',
                top: '50%',
                left: '50%',
                transform: 'translate(-50%, -100%)',
                zIndex: 5,
                pointerEvents: 'none',
                animation: !isMapMoving ? 'pin-bounce 0.5s ease-out' : undefined,
              }}
            >
              <div style={{
                width: 32,
                height: 44,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
              }}>
                <div style={{
                  width: 28,
                  height: 28,
                  borderRadius: '50%',
                  background: selectionStep === 'pickup' ? '#22c55e' : '#FF4D00',
                  border: '3px solid white',
                  boxShadow: `0 3px 10px ${selectionStep === 'pickup' ? 'rgba(34,197,94,0.5)' : 'rgba(255,77,0,0.5)'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}>
                  <div style={{ width: 8, height: 8, borderRadius: '50%', background: 'white' }} />
                </div>
                <div style={{
                  width: 0,
                  height: 0,
                  borderLeft: '8px solid transparent',
                  borderRight: '8px solid transparent',
                  borderTop: `10px solid ${selectionStep === 'pickup' ? '#22c55e' : '#FF4D00'}`,
                  marginTop: -2,
                }} />
              </div>
            </div>
            {/* Pin shadow */}
            <div
              key={`shadow-${bounceKey}`}
              style={{
                position: 'absolute',
                top: 'calc(50% + 2px)',
                left: '50%',
                transform: 'translateX(-50%)',
                width: 14,
                height: 5,
                borderRadius: '50%',
                background: 'rgba(0,0,0,0.3)',
                zIndex: 4,
                pointerEvents: 'none',
                animation: !isMapMoving ? 'pin-shadow-bounce 0.5s ease-out' : undefined,
              }}
            />
          </>
        )}

        {/* Bottom address bar + confirm button */}
        {selectionStep !== 'done' && (
          <div
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              background: 'rgba(26,26,46,0.95)',
              backdropFilter: 'blur(8px)',
              padding: '0.75rem 1rem',
              borderRadius: '0 0 0.75rem 0.75rem',
              zIndex: 15,
            }}
          >
            <div style={{
              fontSize: '0.8rem',
              color: '#e5e5e5',
              marginBottom: '0.5rem',
              minHeight: '1.2em',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}>
              {centerAddressLoading ? (
                <span style={{ color: '#888' }}>{t('book.detecting_address', { defaultValue: 'Detectando direcci\u00f3n...' })}</span>
              ) : centerAddress ? (
                shownAddress(centerAddress)
              ) : (
                <span style={{ color: '#888' }}>{t('book.detecting_address', { defaultValue: 'Detectando direcci\u00f3n...' })}</span>
              )}
            </div>
            <button
              type="button"
              onClick={handleConfirmCenter}
              disabled={!confirmReady}
              style={{
                width: '100%',
                padding: '0.7rem',
                borderRadius: '0.5rem',
                border: 'none',
                background: selectionStep === 'pickup' ? 'var(--success-button-bg)' : '#FF4D00',
                color: selectionStep === 'pickup' ? 'white' : 'var(--on-primary)',
                fontSize: '0.9rem',
                fontWeight: 700,
                cursor: confirmReady ? 'pointer' : 'wait',
                opacity: confirmReady ? 1 : 0.7,
                transition: 'opacity 0.2s',
              }}
            >
              {selectionStep === 'pickup' ? t('book.confirm_pickup', { defaultValue: 'Confirmar recogida' }) : t('book.confirm_dropoff', { defaultValue: 'Confirmar destino' })}
            </button>
          </div>
        )}

        {/* Geolocation loading pill */}
        {locationLoading && !pickup && !dropoff && (
          <div
            style={{
              position: 'absolute',
              bottom: 60,
              left: '50%',
              transform: 'translateX(-50%)',
              background: 'rgba(26,26,46,0.9)',
              backdropFilter: 'blur(8px)',
              padding: '0.5rem 1rem',
              borderRadius: '0.5rem',
              zIndex: 10,
              fontSize: '0.8rem',
              fontWeight: 500,
              color: '#e5e5e5',
              whiteSpace: 'nowrap',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#3b82f6', animation: 'pulse-geo 1.5s infinite' }} />
            {t('book.detecting_location', { defaultValue: 'Detectando tu ubicación...' })}
          </div>
        )}

        {/* Route loading overlay */}
        {routeLoading && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(26,26,46,0.7)',
              zIndex: 10,
              borderRadius: '0.75rem',
              fontSize: '0.875rem',
              fontWeight: 600,
              color: '#fff',
            }}
          >
            {t('book.route_loading', { defaultValue: 'Calculando ruta...' })}
          </div>
        )}
      </div>

      {/* Use my location button */}
      <button
        type="button"
        onClick={onRequestLocation}
        disabled={locationLoading || selectionStep === 'done'}
        style={{
          width: '100%',
          padding: '0.625rem',
          borderRadius: '0.5rem',
          border: '1px solid #333',
          background: '#1a1a2e',
          cursor: locationLoading || selectionStep === 'done' ? 'not-allowed' : 'pointer',
          fontSize: '0.85rem',
          fontWeight: 500,
          color: selectionStep === 'done' ? '#555' : '#e5e5e5',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '0.5rem',
          opacity: selectionStep === 'done' ? 0.5 : 1,
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#3b82f6', display: 'inline-block' }} />
        {locationLoading ? t('book.map_locating', { defaultValue: 'Localizando...' }) : t('book.map_use_my_location', { defaultValue: 'Usar mi ubicaci\u00f3n' })}
      </button>

      {/* Nearby vehicles count */}
      {nearbyVehicles.length > 0 && (
        <p style={{
          fontSize: '0.8rem', fontWeight: 600, color: '#22c55e',
          textAlign: 'center', margin: 0,
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.375rem',
        }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: '#22c55e', display: 'inline-block' }} />
          {t('book.nearby_vehicles', { count: nearbyVehicles.length, defaultValue: '{{count}} veh\u00edculos cerca' })}
        </p>
      )}

      {/* Location error */}
      {locationError && selectionStep !== 'done' && (
        <p style={{ fontSize: '0.8rem', color: '#ef4444', textAlign: 'center', margin: 0 }}>
          {locationError === 'denied' ? t('book.map_location_denied', { defaultValue: 'Acceso a ubicaci\u00f3n denegado. Selecciona un punto en el mapa.' }) : t('book.map_location_unavailable', { defaultValue: 'Ubicaci\u00f3n no disponible. Selecciona un punto en el mapa.' })}
        </p>
      )}

      {/* Preset buttons removed — user types address or clicks map */}
    </div>
  );
}
