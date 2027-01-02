import React, { useEffect, useRef, useCallback, useMemo } from 'react';
import { View } from 'react-native';
import { useTranslation } from '@tricigo/i18n';
import { Text } from '@tricigo/ui/Text';
import { createMapboxWebMap, CUBA_CENTER, cubaZoomFor, MAP_THEME, reverseGeocode, searchOriginInCuba } from '@tricigo/utils';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { recentPosition } from '@/lib/latestPosition';
import { readCachedLocation } from '@/lib/userLocation';
import { useWebMapStyle } from '@/hooks/useWebMapStyle';
import { ensureMapboxCSS, getWebMapbox, paintBase, webPins } from '@/lib/webMap';
import { MapVeil } from './map/mapStyle';

interface SavedLocation {
  label: string;
  address: string;
  latitude: number;
  longitude: number;
}

interface Props {
  locations: SavedLocation[];
  selectMode?: boolean;
  onMapClick?: (lat: number, lng: number, address: string) => void;
  selectedIndex?: number | null;
  height?: number;
}

export default function SavedLocationsMapWeb({ locations, selectMode, onMapClick, selectedIndex, height = 260 }: Props) {
  const mapboxgl = getWebMapbox();
  // The app's theme, followed while the map is open (TG-8).
  const { t } = useTranslation('rider');
  const look = useWebMapStyle();
  const { theme, tokens, styleURL, attempt, onLoaded } = look;
  // The map outlives the theme it was opened with: who hears that a style loaded is the one of now.
  // Set in the same pass that asks for the style, before it (the effects run in order).
  const onLoadedRef = useRef(onLoaded);
  useEffect(() => { onLoadedRef.current = onLoaded; }, [onLoaded]);
  const reducedMotion = useReducedMotion();
  const themeRef = useRef(theme);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const clickMarkerRef = useRef<mapboxgl.Marker | null>(null);

  // Keep the original indices: the editor still points into the unfiltered list.
  const places = useMemo(() => locations.flatMap((place, index) =>
    searchOriginInCuba(place) ? [{ place, index }] : []), [locations]);
  const selected = places.find(({ index }) => index === selectedIndex);
  const frame = selected ? [selected] : places;
  const first = frame[0]?.place;
  const recent = first ? null : searchOriginInCuba(recentPosition());
  const origin = first ?? recent ?? CUBA_CENTER;
  // Without a position, the whole island in the size the map has (TG-33).
  const zoomNow = () => first ? 15 : recent ? 13 : cubaZoomFor(containerRef.current?.clientWidth ?? 0, height);
  const framedMap = useRef<{ map: mapboxgl.Map; key: string } | null>(null);

  // Initialize map
  useEffect(() => {
    if (!mapboxgl || !containerRef.current || mapRef.current) return;
    ensureMapboxCSS();
    // The Mapbox logo and the attribution stay on the map (Mapbox's terms). Nothing is over this card.
    const map = createMapboxWebMap(mapboxgl, {
      container: containerRef.current,
      style: styleURL,
      center: [origin.longitude, origin.latitude],
      zoom: zoomNow(),
    }, 'bottom-left');
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => map.resize());
    // Also after the theme changes: the new style brings Mapbox's own colours.
    map.on('style.load', () => {
      paintBase(map, themeRef.current);
      onLoadedRef.current();
    });
    mapRef.current = map;

    return () => { map.remove(); mapRef.current = null; clickMarkerRef.current = null; };
    // One map, and another one to try again: the theme has its own effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapboxgl, attempt]);

  const shownStyle = useRef({ styleURL, attempt });
  useEffect(() => {
    const before = shownStyle.current;
    shownStyle.current = { styleURL, attempt };
    themeRef.current = theme;
    // A map that was just built has it already.
    if (before.styleURL === styleURL || before.attempt !== attempt) return;
    mapRef.current?.setStyle(styleURL, { diff: false } as never);
  }, [styleURL, attempt, theme]);

  // Handle map clicks in select mode
  const handleMapClick = useCallback(async (e: mapboxgl.MapMouseEvent) => {
    if (!onMapClick || !mapRef.current || !mapboxgl) return;
    const { lat, lng } = e.lngLat;

    if (clickMarkerRef.current) clickMarkerRef.current.remove();
    const marker = new mapboxgl.Marker({ element: webPins.dropoff(MAP_THEME[themeRef.current]), anchor: 'bottom' })
      .setLngLat([lng, lat])
      .addTo(mapRef.current);
    clickMarkerRef.current = marker;

    const address = await reverseGeocode(lat, lng) || `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    // A newer tap replaces the marker. Leaving selection removes it, and
    // unmounting the map clears mapRef. Only the active pin can reopen the form.
    if (!mapRef.current || clickMarkerRef.current !== marker) return;
    onMapClick(lat, lng, address);
  }, [onMapClick, mapboxgl]);

  // Toggle select mode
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
    return () => { map.off('click', handleMapClick); };
  }, [selectMode, handleMapClick, attempt]);

  // Update markers when locations change
  useEffect(() => {
    if (!mapboxgl || !mapRef.current) return;
    const map = mapRef.current;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    places.forEach(({ place: loc, index: i }) => {
      const marker = new mapboxgl.Marker({
        element: webPins.place(tokens, loc.label[0]?.toUpperCase() || '?', selectedIndex === i),
      })
        .setLngLat([loc.longitude, loc.latitude])
        .addTo(map);
      markersRef.current.push(marker);
    });
  }, [places, selectedIndex, tokens, mapboxgl, attempt]);

  // The parent rebuilds its array on each render. A new label or theme
  // changes markers, not the camera the rider has just positioned.
  const frameKey = JSON.stringify(frame.map(({ place }) => [place.longitude, place.latitude]));
  useEffect(() => {
    const map = mapRef.current;
    if (!mapboxgl || !map) return;
    const opening = framedMap.current?.map !== map;
    if (!opening && (selectMode || framedMap.current?.key === frameKey)) return;
    framedMap.current = { map, key: frameKey };

    const duration = reducedMotion ? 0 : 800;
    if (frame.length > 1) {
      const bounds = new mapboxgl.LngLatBounds();
      for (const { place } of frame) bounds.extend([place.longitude, place.latitude]);
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration });
      return;
    }
    if (!opening) map.flyTo({ center: [origin.longitude, origin.latitude], zoom: zoomNow(), duration });
    if (first || recent) return;

    // A cached position is a camera hint only. Do not ask for GPS or let a
    // late read override a gesture, a selected pin or a new list of places.
    let cancelled = false;
    const cancel = () => { cancelled = true; };
    map.on('movestart', cancel);
    void readCachedLocation().then((cached) => {
      const point = searchOriginInCuba(cached);
      if (!cancelled && !clickMarkerRef.current && point) {
        map.flyTo({ center: [point.longitude, point.latitude], zoom: 13, duration });
      }
    });
    return () => {
      cancel();
      map.off('movestart', cancel);
    };
    // The key represents the points. Motion preferences only control the next move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameKey, selectMode, mapboxgl, attempt]);

  if (!mapboxgl) {
    return (
      <View style={{ height, backgroundColor: tokens.base.land, borderRadius: 16, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <Text accessibilityRole="alert" style={{ color: tokens.base.label, textAlign: 'center' }}>{t('map.unavailable')}</Text>
      </View>
    );
  }

  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden', marginBottom: 16, borderWidth: selectMode ? 2 : 1, borderColor: selectMode ? tokens.route.center : tokens.base.roadEdge }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
      <MapVeil key={`veil-${look.load}`} map={look} />
    </View>
  );
}
