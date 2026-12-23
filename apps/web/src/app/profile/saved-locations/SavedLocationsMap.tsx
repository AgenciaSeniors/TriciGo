'use client';

import { useEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from '@tricigo/i18n/web';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import { followPageAppearance, pageMapStyle } from '@/lib/mapAppearance';
import { HAVANA_CENTER, escapeHtml } from '@tricigo/utils';
import { MAPBOX_TOKEN, HAS_MAPBOX_TOKEN } from '@/config/mapbox';
import { useShownAddress } from '@/lib/useShownAddress';
import { MapUnavailable } from '@/components/MapUnavailable';
import { createWebMap } from '@/lib/createWebMap';
import styles from '@/components/ui/ui.module.css';

mapboxgl.accessToken = MAPBOX_TOKEN;

const LIGHT_STYLE = 'mapbox://styles/mapbox/streets-v12';

interface SavedLocation {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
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
}

/** The place's initial on the brand's orange, in black: white is 3.3:1 on it. The selected one is bigger. */
function createMarkerEl(label: string, isSelected: boolean): HTMLDivElement {
  const el = document.createElement('div');
  el.style.cursor = 'pointer';
  // 44px to touch; the point stays at the bottom, in the middle.
  el.style.padding = isSelected ? '4px 4px 0' : '7px 7px 0';
  el.innerHTML = `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
      <div style="
        width:${isSelected ? 36 : 30}px;
        height:${isSelected ? 36 : 30}px;
        border-radius:50%;
        background:var(--primary, #FF4D00);
        border:3px solid white;
        box-shadow:0 2px 8px rgba(0,0,0,0.3);
        display:flex;
        align-items:center;
        justify-content:center;
        color:var(--on-primary, #000);
        font-weight:700;
        font-size:${isSelected ? '14px' : '12px'};
        transition:all 0.2s ease;
      ">${escapeHtml(label[0]?.toUpperCase() || '?')}</div>
      <div style="
        width:0;height:0;
        border-left:6px solid transparent;
        border-right:6px solid transparent;
        border-top:8px solid var(--primary, #FF4D00);
        margin-top:-1px;
      "></div>
    </div>
  `;
  return el;
}

function createClickMarkerEl(): HTMLDivElement {
  const el = document.createElement('div');
  el.innerHTML = `
    <div style="position:relative;display:flex;flex-direction:column;align-items:center;">
      <div style="
        position:absolute;
        width:40px;height:40px;
        border-radius:50%;
        background:rgba(255,77,0,0.2);
        animation:pulse-click 1.5s ease-out infinite;
        top:-5px;left:-5px;
      "></div>
      <div style="
        width:30px;height:30px;
        border-radius:50%;
        background:var(--primary, #FF4D00);
        border:3px solid white;
        box-shadow:0 2px 8px rgba(0,0,0,0.3);
        display:flex;
        align-items:center;
        justify-content:center;
        color:var(--on-primary, #000);
        font-size:16px;
      ">+</div>
      <div style="
        width:0;height:0;
        border-left:6px solid transparent;
        border-right:6px solid transparent;
        border-top:8px solid var(--primary, #FF4D00);
        margin-top:-1px;
      "></div>
    </div>
    <style>
      @keyframes pulse-click {
        0% { transform: scale(0.8); opacity: 1; }
        100% { transform: scale(2); opacity: 0; }
      }
    </style>
  `;
  return el;
}

export default function SavedLocationsMap({ locations, onMapClick, selectedIndex, selectMode }: SavedLocationsMapProps) {
  const { t } = useTranslation('web');
  const { shownAddress } = useShownAddress();
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const clickMarkerRef = useRef<mapboxgl.Marker | null>(null);
  const popupsRef = useRef<mapboxgl.Popup[]>([]);
  const [mapUnavailable, setMapUnavailable] = useState(false);

  // Initialize map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current || mapUnavailable) return;

    const created = createWebMap({
      container: mapContainerRef.current,
      style: pageMapStyle(LIGHT_STYLE),
      center: [HAVANA_CENTER.longitude, HAVANA_CENTER.latitude],
      zoom: 13,
      attributionControl: false,
    }, () => setMapUnavailable(true));
    if (!created) return;
    const { map, stopWatching } = created;

    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    const appearance = followPageAppearance(map, { light: LIGHT_STYLE });
    mapRef.current = map;

    return () => {
      stopWatching();
      appearance.stop();
      map.remove();
      mapRef.current = null;
    };
  }, [mapUnavailable]);

  // Handle map clicks in select mode
  const handleMapClick = useCallback((e: mapboxgl.MapMouseEvent) => {
    if (!onMapClick || !mapRef.current) return;
    const { lat, lng } = e.lngLat;

    // Place temporary click marker
    if (clickMarkerRef.current) clickMarkerRef.current.remove();
    clickMarkerRef.current = new mapboxgl.Marker({ element: createClickMarkerEl(), anchor: 'bottom' })
      .setLngLat([lng, lat])
      .addTo(mapRef.current);

    onMapClick(lat, lng);
  }, [onMapClick]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectMode) {
      map.getCanvas().style.cursor = 'crosshair';
      map.on('click', handleMapClick);
    } else {
      map.getCanvas().style.cursor = '';
      map.off('click', handleMapClick);
      if (clickMarkerRef.current) {
        clickMarkerRef.current.remove();
        clickMarkerRef.current = null;
      }
    }

    return () => {
      map.off('click', handleMapClick);
    };
  }, [selectMode, handleMapClick]);

  // Update markers when locations change
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Remove old markers and popups
    markersRef.current.forEach(m => m.remove());
    markersRef.current = [];
    popupsRef.current.forEach(p => p.remove());
    popupsRef.current = [];

    if (locations.length === 0) return;

    const bounds = new mapboxgl.LngLatBounds();

    locations.forEach((loc, i) => {
      if (!loc.latitude || !loc.longitude) return;

      const isSelected = selectedIndex === i;
      // The address can carry the name of a place from OSM and other sources: escaped.
      const popup = new mapboxgl.Popup({ offset: 25, closeButton: false })
        .setHTML(`<div style="font-weight:600;font-size:0.85rem;">${escapeHtml(loc.label)}</div><div style="font-size:0.75rem;color:var(--text-secondary);max-width:200px;">${escapeHtml(shownAddress(loc.address))}</div>`);

      const marker = new mapboxgl.Marker({
        element: createMarkerEl(loc.label, isSelected),
        anchor: 'bottom',
      })
        .setLngLat([loc.longitude, loc.latitude])
        .setPopup(popup)
        .addTo(map);

      if (isSelected) {
        popup.addTo(map);
      }

      markersRef.current.push(marker);
      popupsRef.current.push(popup);
      bounds.extend([loc.longitude, loc.latitude]);
    });

    // Fit bounds to show all markers
    if (locations.length === 1) {
      map.flyTo({ center: [locations[0].longitude, locations[0].latitude], zoom: 15, duration: 800 });
    } else {
      // More room at the right: the zoom buttons are over the map there.
      map.fitBounds(bounds, { padding: { top: 60, right: 86, bottom: 40, left: 40 }, maxZoom: 15, duration: 800 });
    }
  }, [locations, selectedIndex, shownAddress]);

  if (!HAS_MAPBOX_TOKEN) return <MapUnavailable />;

  return (
    <div
      key={mapUnavailable ? 'unavailable' : 'map'}
      ref={mapUnavailable ? null : mapContainerRef}
      className={styles.map}
      style={{
        width: '100%',
        height: 280,
        borderRadius: '1rem',
        overflow: 'hidden',
        border: selectMode ? '2px solid var(--primary)' : '1px solid var(--border-light)',
        transition: 'border-color 0.2s ease',
      }}
    >
      {mapUnavailable && <MapUnavailable message={t('map_unavailable.browser')} />}
    </div>
  );
}
