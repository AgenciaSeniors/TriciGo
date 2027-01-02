'use client';

// The map of the booking (TG-8): the rider moves it under a pin to choose the
// pickup and the destination, and then sees the whole trip. In the colours of
// the brand and in the theme of the page.

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { MAP_ROUTE, MIN_PICK_ZOOM, type GeoPoint, type LocationPreset, type MapThemeName } from '@tricigo/utils';
import type { NearbyVehicle, ServiceTypeSlug } from '@tricigo/types';
import { useTranslation } from '@tricigo/i18n/web';
import { MapStatus } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { MapUnavailable } from '@/components/MapUnavailable';
import { DEMO_MODE, getMapFallbackCoordLngLat, getMapFallbackZoom } from '@/config/demo';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { useShownAddress } from '@/lib/useShownAddress';
import { boundsOf, framePadding } from '@/lib/map/camera';
import { DROPOFF_PIN_SVG } from '@/lib/map/dropoffPin';
import { dropoffMarker, pickupMarker, selfMarker, stopMarker } from '@/lib/map/markers';
import { NEARBY_SOURCE, showNearbyVehicles } from '@/lib/map/nearbyVehicles';
import { joinedTo } from '@/lib/map/path';
import { addRoute, paintRoute, routeData } from '@/lib/map/route';
import { useWebMap } from '@/lib/map/useWebMap';
import '@/lib/map/map.css';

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
  routeLoading: boolean;
  nearbyVehicles?: NearbyVehicle[];
  selectedServiceType?: ServiceTypeSlug;
  initialCenter?: { latitude: number; longitude: number };
  /** TG-126 (F25): the map center that `centerAddress` was looked up for (also
   *  when the lookup failed). Confirming waits until it is the settled center. */
  centerAddressPoint?: { latitude: number; longitude: number } | null;
  /** `tooFar`: seen from so far that the center says nothing of where the rider is (TG-33). */
  onMapCenterChange?: (center: { latitude: number; longitude: number }, tooFar: boolean) => void;
  /** The rider moved the map by hand (a gesture, not a fly): pending GPS fills stop (review round 1, B07). */
  onUserMove?: () => void;
}

const ROUTE_SOURCE = 'route';
const NO_STOPS: LocationPreset[] = [];
const NO_VEHICLES: NearbyVehicle[] = [];
const STREET_ZOOM = 16;
const MOVE_MS = 800;
/** How far from the middle a chosen end is left, so the pin of the other one is not on top of it. */
const ASIDE_PX = 88;

/** Up close, the map does not leave the country. */
const CUBA_EDGES: [[number, number], [number, number]] = [[-85.5, 19.5], [-73.5, 23.8]];
/** From far away, the same width and room above and below: Mapbox comes closer until the bounds fill the box, and in the one of a phone, taller than the island, that left both ends of Cuba out (TG-33). */
const CUBA_FROM_FAR: [[number, number], [number, number]] = [[-85.5, 0], [-73.5, 40]];

/** Two map centers are the same point up to floating-point roundoff. */
function samePoint(a: GeoPoint, b: GeoPoint): boolean {
  return Math.abs(a.latitude - b.latitude) < 1e-9 && Math.abs(a.longitude - b.longitude) < 1e-9;
}

export default function BookingMap({
  pickup,
  dropoff,
  waypoints = NO_STOPS,
  userLocation,
  onRequestLocation,
  onConfirmLocation,
  onMapUnavailable,
  locationLoading,
  locationError,
  selectionStep,
  centerAddress,
  centerAddressLoading,
  flyToTarget,
  routeCoords,
  routeLoading,
  nearbyVehicles = NO_VEHICLES,
  initialCenter,
  onMapCenterChange,
  onUserMove,
  centerAddressPoint = null,
}: BookingMapProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const hintId = useId();
  const [isMapMoving, setIsMapMoving] = useState(false);
  // TG-126 (F25): the center the map last settled on (load or move end).
  const [settledCenter, setSettledCenter] = useState<GeoPoint | null>(null);
  // TG-33: without a position the map opens on the whole island, and a point of that view is nobody's door.
  const [tooFar, setTooFar] = useState(false);
  const latest = useRef({ onMapCenterChange, onUserMove });
  latest.current = { onMapCenterChange, onUserMove };

  // Review round 1 (B06): a center is published only once the camera is still.
  const publishCenter = useCallback((map: mapboxgl.Map) => {
    if (map.isMoving()) return;
    const far = map.getZoom() < MIN_PICK_ZOOM;
    // Before asking for the center: these bounds may move it.
    if (!DEMO_MODE) map.setMaxBounds(far ? CUBA_FROM_FAR : CUBA_EDGES);
    const { lat, lng } = map.getCenter();
    const point = { latitude: lat, longitude: lng };
    setSettledCenter(point);
    setTooFar(far);
    latest.current.onMapCenterChange?.(point, far);
  }, []);

  const choosing = selectionStep !== 'done';
  const { containerRef, map, styleVersion, state, unavailable, retry, setSourceData, isChanging } = useWebMap({
    // To choose a point is to move the map, with the finger it is asked with. Once
    // the trip is chosen it is one more thing of the page, on the way to the button.
    sharesScroll: !choosing,
    name: t('map.booking', { defaultValue: 'Mapa para elegir la recogida y el destino' }),
    // When the page gives a starting point, use it. Otherwise the same fallback
    // the page uses (getMapFallbackLatLng): all of Cuba in production (TG-33),
    // the demo city in demo mode. TG-126 (F25): an untouched map used to confirm
    // the middle of Cuba with a text of La Habana. From this far nothing is
    // confirmed (`tooFar`).
    camera: () => ({
      center: initialCenter ? [initialCenter.longitude, initialCenter.latitude] : getMapFallbackCoordLngLat(),
      zoom: getMapFallbackZoom(containerRef.current?.clientWidth ?? 0),
      // Cuba bounds only in production. Demo mode disables the bound so
      // the map can pan to São Paulo / Rio / Brasília / etc. without
      // snapping back into the Cuban rectangle.
      maxBounds: DEMO_MODE ? undefined : CUBA_FROM_FAR,
    }),
    ownSources: [ROUTE_SOURCE, NEARBY_SOURCE],
    onCreate: (next) => {
      // The camera is followed from the start, not from its first style.
      next.on('movestart', (e) => {
        setIsMapMoving(true);
        if ('originalEvent' in e && e.originalEvent) latest.current.onUserMove?.();
      });
      next.on('moveend', () => {
        if (next.isMoving()) return;
        setIsMapMoving(false);
        publishCenter(next);
      });
    },
    onOpen: (next, theme) => {
      addRoute(next, ROUTE_SOURCE, MAP_ROUTE.preview, theme);
      // At the start too: maxBounds may have clamped the initial camera.
      publishCenter(next);
    },
    onTheme: (next, theme: MapThemeName) => paintRoute(next, ROUTE_SOURCE, MAP_ROUTE.preview, theme),
    onUnavailable: onMapUnavailable,
  });

  /* ── Confirm the point under the pin ── */
  // TG-126 (F25): ready only when the map is there and still, and the address
  // shown was looked up for the point it settled on.
  const confirmReady = !!map && !isMapMoving && !tooFar && !centerAddressLoading
    && !!settledCenter && !!centerAddressPoint && samePoint(settledCenter, centerAddressPoint);
  const handleConfirmCenter = () => {
    if (!map || selectionStep === 'done' || !confirmReady || map.isMoving() || map.getZoom() < MIN_PICK_ZOOM) return;
    const { lat, lng } = map.getCenter();
    const point = { latitude: lat, longitude: lng };
    // The camera may have moved since the address was looked up: describe the
    // new point first instead of confirming it with the old text.
    if (!centerAddressPoint || !samePoint(point, centerAddressPoint)) {
      publishCenter(map);
      return;
    }
    const text = centerAddress || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    onConfirmLocation({ label: text, address: text, ...point });
  };

  /* ── The pins ── */
  const pickupName = t('book.map_pickup_label', { defaultValue: 'Recogida' });
  const dropoffName = t('book.map_dropoff_label', { defaultValue: 'Destino' });
  const selfName = t('map.you', { defaultValue: 'Tu ubicación' });
  useEffect(() => {
    if (!map || !pickup) return;
    const marker = new mapboxgl.Marker({ element: pickupMarker(pickupName), anchor: 'center' })
      .setLngLat([pickup.longitude, pickup.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, pickup, pickupName]);
  useEffect(() => {
    if (!map || !dropoff) return;
    const marker = new mapboxgl.Marker({ element: dropoffMarker(dropoffName), anchor: 'bottom' })
      .setLngLat([dropoff.longitude, dropoff.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, dropoff, dropoffName]);
  useEffect(() => {
    if (!map) return;
    const markers = waypoints.map((stop, i) =>
      new mapboxgl.Marker({
        element: stopMarker(i + 1, t('rider:map.stop_marker', { n: i + 1, defaultValue: 'Parada {{n}}' })),
        anchor: 'center',
      })
        .setLngLat([stop.longitude, stop.latitude])
        .addTo(map));
    return () => { for (const marker of markers) marker.remove(); };
  }, [map, waypoints, t]);
  const selfLat = userLocation?.latitude;
  const selfLng = userLocation?.longitude;
  useEffect(() => {
    if (!map || selfLat == null || selfLng == null) return;
    const marker = new mapboxgl.Marker({ element: selfMarker(selfName), anchor: 'center' })
      .setLngLat([selfLng, selfLat])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, selfLat, selfLng, selfName]);

  /* ── The route, from pin to pin ── */
  useEffect(() => {
    if (!map) return;
    const line = !pickup || !dropoff ? []
      : routeCoords && routeCoords.length > 1
        ? joinedTo(pickup, routeCoords.map(([latitude, longitude]) => ({ latitude, longitude })), dropoff)
        // Nobody could tell the way: straight lines through the stops. While it is
        // asked for there is no line, so none has to be taken back.
        : routeLoading ? [] : [pickup, ...waypoints, dropoff];
    setSourceData(ROUTE_SOURCE, routeData(line));
  }, [map, routeCoords, routeLoading, pickup, dropoff, waypoints, setSourceData]);

  /* ── The camera ── */
  const seeTrip = useCallback((points: readonly GeoPoint[]) => {
    const box = containerRef.current;
    const bounds = boundsOf(points);
    if (!map || !box || !bounds) return;
    // The address bar went away with the last end: the map has grown, and is told
    // now, so the camera is computed for the size it has.
    map.resize();
    const padding = framePadding({ width: box.clientWidth, height: box.clientHeight }, { top: 0, bottom: 0 });
    // The padding is for this view only. Mapbox keeps it for the next ones otherwise, and getCenter(),
    // the point that is confirmed, is no longer in the middle of the box, where the pin is.
    if (padding) map.fitBounds(bounds, { padding, retainPadding: false, maxZoom: STREET_ZOOM + 1, duration: MOVE_MS });
  }, [map, containerRef]);
  useEffect(() => {
    if (!map) return;
    if (pickup && dropoff) {
      seeTrip([pickup, ...waypoints, dropoff]);
      return;
    }
    const chosen = pickup ?? dropoff;
    if (chosen) {
      map.flyTo({ center: [chosen.longitude, chosen.latitude], zoom: STREET_ZOOM, offset: [0, ASIDE_PX], duration: MOVE_MS });
    }
  }, [map, pickup, dropoff, waypoints, seeTrip]);
  // A route can go around the box of its ends: the camera shows all of it.
  useEffect(() => {
    if (!map || !pickup || !dropoff || !routeCoords || routeCoords.length < 2) return;
    const line = routeCoords.map(([latitude, longitude]) => ({ latitude, longitude }));
    const box = containerRef.current;
    const around = boundsOf([pickup, ...waypoints, dropoff])!;
    const route = boundsOf(line)!;
    const inside = route[0][0] >= around[0][0] && route[0][1] >= around[0][1]
      && route[1][0] <= around[1][0] && route[1][1] <= around[1][1];
    if (box && !inside) seeTrip([pickup, ...waypoints, dropoff, ...line]);
    // Only a new route: the ends have their own effect above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, routeCoords, seeTrip]);
  // "Use my location" and the first GPS fix. An end that was just chosen is already on its way.
  useEffect(() => {
    if (!map || !flyToTarget || [pickup, dropoff].some((end) => end && samePoint(end, flyToTarget))) return;
    map.flyTo({ center: [flyToTarget.longitude, flyToTarget.latitude], zoom: STREET_ZOOM, duration: MOVE_MS });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, flyToTarget]);

  /* ── The vehicles near the pickup ── */
  useEffect(() => {
    if (!map || (nearbyVehicles.length === 0 && !map.getSource(NEARBY_SOURCE))) return;
    let current = true;
    void showNearbyVehicles(map, nearbyVehicles, () => current && !isChanging(), setSourceData);
    return () => { current = false; };
  }, [map, nearbyVehicles, styleVersion, setSourceData, isChanging]);

  // The hint says how the map is used, to a screen reader too.
  useEffect(() => {
    map?.getCanvas().setAttribute('aria-describedby', hintId);
  }, [map, hintId]);

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;
  if (unavailable) return <MapUnavailable message={t('book.map_unavailable_browser')} />;

  return (
    <div className="booking-map">
      <MapThemeStyle />
      <p id={hintId} className="booking-map-hint" role="status">
        {selectionStep === 'pickup' ? t('book.map_instruction_pickup')
          : selectionStep === 'dropoff' ? t('book.map_instruction_dropoff')
          : t('book.map_instruction_done')}
      </p>

      <div className="booking-map-canvas booking-map-box">
        <div className="map-frame booking-map-view">
          <div ref={containerRef} className="map-canvas" />
          {choosing && (
            <div className={`map-center-pin${isMapMoving ? ' map-center-pin--moving' : ''}`} aria-hidden="true">
              {selectionStep === 'pickup'
                ? <span className="map-pickup map-center-disc" />
                : <span className="map-dropoff" dangerouslySetInnerHTML={{ __html: DROPOFF_PIN_SVG }} />}
            </div>
          )}
          {(routeLoading || (locationLoading && !pickup && !dropoff)) && state === 'ready' && (
            <p className="map-pill" role="status">
              <span className="map-pill-spinner" aria-hidden="true" />
              {routeLoading
                ? t('book.route_loading', { defaultValue: 'Calculando ruta...' })
                : t('book.detecting_location', { defaultValue: 'Detectando tu ubicación...' })}
            </p>
          )}
          <MapStatus state={state} onRetry={retry} />
        </div>

        {choosing && (
          <div className="booking-map-bar">
            <p className="booking-map-address" aria-live="polite">
              {tooFar
                ? t('book.map_come_closer', { defaultValue: 'Acerca el mapa para elegir el punto' })
                : !centerAddressLoading && centerAddress
                ? shownAddress(centerAddress)
                : t('book.detecting_address', { defaultValue: 'Detectando direcci\u00f3n...' })}
            </p>
            <button type="button" className="booking-map-confirm" onClick={handleConfirmCenter} disabled={!confirmReady}>
              {selectionStep === 'pickup'
                ? t('book.confirm_pickup', { defaultValue: 'Confirmar recogida' })
                : t('book.confirm_dropoff', { defaultValue: 'Confirmar destino' })}
            </button>
          </div>
        )}
      </div>

      <button type="button" className="booking-map-locate" onClick={onRequestLocation} disabled={locationLoading || !choosing}>
        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="2" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" />
        </svg>
        {locationLoading
          ? t('book.map_locating', { defaultValue: 'Localizando...' })
          : t('book.map_use_my_location', { defaultValue: 'Usar mi ubicaci\u00f3n' })}
      </button>

      {nearbyVehicles.length > 0 && (
        <p className="booking-map-note">
          {t('book.nearby_vehicles', { count: nearbyVehicles.length, defaultValue: '{{count}} veh\u00edculos cerca' })}
        </p>
      )}

      {locationError && choosing && (
        <p className="booking-map-note" role="alert">
          {locationError === 'denied'
            ? t('book.map_location_denied', { defaultValue: 'Acceso a ubicaci\u00f3n denegado. Selecciona un punto en el mapa.' })
            : t('book.map_location_unavailable', { defaultValue: 'Ubicaci\u00f3n no disponible. Selecciona un punto en el mapa.' })}
        </p>
      )}
    </div>
  );
}
