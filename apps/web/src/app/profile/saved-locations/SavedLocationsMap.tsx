'use client';

// The saved places on a map (TG-8). In select mode, a tap (or Enter, from the
// keyboard) chooses the point of the place that is being edited.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { escapeHtml, HAVANA_CENTER, heldFixedSlot, usablePosition, type GeoPoint } from '@tricigo/utils';
import { useTranslation } from '@tricigo/i18n/web';
import { MapStatus } from '@/components/MapStatus';
import { MapThemeStyle } from '@/components/MapThemeStyle';
import { MapUnavailable } from '@/components/MapUnavailable';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { boundsOf, framePadding } from '@/lib/map/camera';
import { dropoffMarker, placeMarker } from '@/lib/map/markers';
import { usePickPoint } from '@/lib/map/usePickPoint';
import { useWebMap } from '@/lib/map/useWebMap';
import { useShownAddress } from '@/lib/useShownAddress';
import '@/lib/map/map.css';

mapboxgl.accessToken = MAPBOX_TOKEN;

interface SavedLocation {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
  kind?: string | null;
}

interface SavedLocationsMapProps {
  locations: SavedLocation[];
  /**
   * A click in select mode, reported at once. Review round 2 (B11): the page
   * looks the address up under the generation of the click, so an answer that
   * comes after a newer choice is dropped.
   */
  onMapClick?: (lat: number, lng: number) => void;
  selectedIndex?: number | null;
  selectMode?: boolean;
  /** The words that say how to choose a point with the keyboard. */
  hintId?: string;
  /** What the map is of, for a reader. The saved places of the person, unless somebody else says. */
  name?: string;
}

const MOVE_MS = 800;
/** The zoom buttons (44 px and their margin) are over the map at the right, and half a pin beside them. */
const ZOOM_BUTTONS_ROOM = 86;

export default function SavedLocationsMap({ locations, onMapClick, selectedIndex, selectMode, hintId, name }: SavedLocationsMapProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const [picked, setPicked] = useState<GeoPoint | null>(null);

  const { containerRef, map, state, unavailable, retry } = useWebMap({
    name: name ?? t('map.saved_places', { defaultValue: 'Mapa de tus lugares guardados' }),
    camera: () => ({ center: [HAVANA_CENTER.longitude, HAVANA_CENTER.latitude], zoom: 13 }),
    sharesScroll: true,
  });

  const places = useMemo(
    () => locations.flatMap((place, index) => {
      const point = place.latitude && place.longitude ? usablePosition(place.latitude, place.longitude) : null;
      return point ? [{ ...place, point, index, slot: heldFixedSlot(locations, index) ?? 'other' as const }] : [];
    }),
    [locations],
  );

  /* ── Its pins ── */
  useEffect(() => {
    if (!map) return;
    const markers = places.map(({ label, address, point, index, slot }) => {
      const selected = selectedIndex === index;
      // The address can carry the name of a place from OSM and other sources: escaped.
      const popup = new mapboxgl.Popup({ offset: 48, closeButton: false, maxWidth: '240px' })
        .setHTML(`<p class="map-popup-title">${escapeHtml(label)}</p><p class="map-popup-text">${escapeHtml(shownAddress(address))}</p>`);
      const marker = new mapboxgl.Marker({ element: placeMarker(slot, label, selected), anchor: 'bottom' })
        .setLngLat([point.longitude, point.latitude])
        .setPopup(popup)
        .addTo(map);
      if (selected) popup.addTo(map);
      return { marker, popup };
    });
    return () => {
      for (const { marker, popup } of markers) {
        popup.remove();
        marker.remove();
      }
    };
  }, [map, places, selectedIndex, shownAddress]);

  /* ── All of them in view, and the chosen one in the middle ── */
  const chosen = places.find((p) => p.index === selectedIndex)?.point ?? null;
  const first = useRef(true);
  useEffect(() => {
    const box = containerRef.current;
    if (!map || !box || places.length === 0) return;
    const duration = first.current ? 0 : MOVE_MS;
    first.current = false;
    const padding = framePadding({ width: box.clientWidth, height: box.clientHeight }, { top: 0, bottom: 0 });
    const bounds = boundsOf(chosen ? [chosen] : places.map((p) => p.point));
    // Kept, the padding would move the center of the map, the point of Enter, away from its cross.
    if (padding && bounds) {
      map.fitBounds(bounds, { padding: { ...padding, right: ZOOM_BUTTONS_ROOM }, retainPadding: false, maxZoom: 15, duration });
    }
  }, [map, places, chosen, containerRef]);

  /* ── Choosing a point ── */
  const choose = useCallback((latitude: number, longitude: number) => {
    setPicked({ latitude, longitude });
    onMapClick?.(latitude, longitude);
  }, [onMapClick]);
  usePickPoint(map, selectMode && onMapClick ? choose : undefined);
  useEffect(() => {
    if (!selectMode) setPicked(null);
  }, [selectMode]);
  // The keys of the map work as soon as it is asked for. One that comes late does
  // not take the focus from whoever went on to something else.
  const askedFrom = useRef<Element | null>(null);
  useEffect(() => {
    askedFrom.current = selectMode ? document.activeElement : null;
  }, [selectMode]);
  useEffect(() => {
    if (!map || !selectMode) return;
    const canvas = map.getCanvas();
    if (hintId) canvas.setAttribute('aria-describedby', hintId);
    if (document.activeElement === askedFrom.current) canvas.focus({ preventScroll: true });
    return () => canvas.removeAttribute('aria-describedby');
  }, [map, selectMode, hintId]);
  const pickedName = t('map.picked_point', { defaultValue: 'Punto elegido' });
  useEffect(() => {
    if (!map || !picked) return;
    const marker = new mapboxgl.Marker({ element: dropoffMarker(pickedName), anchor: 'bottom' })
      .setLngLat([picked.longitude, picked.latitude])
      .addTo(map);
    return () => { marker.remove(); };
  }, [map, picked, pickedName]);

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;

  return (
    <div className={`map-frame saved-places-map${selectMode ? ' map-frame--pick' : ''}`}>
      <MapThemeStyle />
      {unavailable ? <MapUnavailable message={t('map_unavailable.browser')} /> : (
        <>
          <div ref={containerRef} className="map-canvas" />
          <MapStatus state={state} onRetry={retry} />
        </>
      )}
    </div>
  );
}
