import React, { useEffect, useRef, useCallback } from 'react';
import { View } from 'react-native';
import { HAVANA_CENTER, mapStyleFor, MAP_THEME, reverseGeocode, type MapThemeName } from '@tricigo/utils';
import { useReducedMotion } from '@tricigo/ui/hooks/useReducedMotion';
import { useThemeStore } from '@/stores/theme.store';
import { ensureMapboxCSS, getWebMapbox, paintBase, webPins } from '@/lib/webMap';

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
  const theme: MapThemeName = useThemeStore((st) => st.resolvedScheme) === 'dark' ? 'dark' : 'light';
  const tokens = MAP_THEME[theme];
  const reducedMotion = useReducedMotion();
  const themeRef = useRef(theme);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<mapboxgl.Map | null>(null);
  const markersRef = useRef<mapboxgl.Marker[]>([]);
  const clickMarkerRef = useRef<mapboxgl.Marker | null>(null);

  // Initialize map
  useEffect(() => {
    if (!mapboxgl || !containerRef.current || mapRef.current) return;
    ensureMapboxCSS();
    const map = new mapboxgl.Map({
      container: containerRef.current,
      style: mapStyleFor(themeRef.current),
      center: [HAVANA_CENTER.longitude, HAVANA_CENTER.latitude],
      zoom: 13,
      attributionControl: false,
    });
    map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), 'top-right');
    map.on('load', () => map.resize());
    // Also after the theme changes: the new style brings Mapbox's own colours.
    map.on('style.load', () => paintBase(map, themeRef.current));
    mapRef.current = map;

    return () => { map.remove(); mapRef.current = null; };
  }, [mapboxgl]);

  useEffect(() => {
    if (themeRef.current === theme) return;
    themeRef.current = theme;
    mapRef.current?.setStyle(mapStyleFor(theme), { diff: false } as never);
  }, [theme]);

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
  }, [selectMode, handleMapClick]);

  // Update markers when locations change
  useEffect(() => {
    if (!mapboxgl || !mapRef.current) return;
    const map = mapRef.current;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (locations.length === 0) return;

    const bounds = new mapboxgl.LngLatBounds();
    locations.forEach((loc, i) => {
      if (!loc.latitude || !loc.longitude) return;
      const marker = new mapboxgl.Marker({
        element: webPins.place(tokens, loc.label[0]?.toUpperCase() || '?', selectedIndex === i),
      })
        .setLngLat([loc.longitude, loc.latitude])
        .addTo(map);
      markersRef.current.push(marker);
      bounds.extend([loc.longitude, loc.latitude]);
    });

    if (locations.length === 1) {
      // Bugfix: guard `locations[0]` for noUncheckedIndexedAccess —
      // length === 1 proves it exists but TS can't see that.
      const first = locations[0]!;
      map.flyTo({ center: [first.longitude, first.latitude], zoom: 15, duration: reducedMotion ? 0 : 800 });
    } else {
      map.fitBounds(bounds, { padding: 60, maxZoom: 15, duration: reducedMotion ? 0 : 800 });
    }
    // Only the places move the map; the setting says how.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locations, selectedIndex, tokens, mapboxgl]);

  if (!mapboxgl) {
    return <View style={{ height, backgroundColor: tokens.base.land, borderRadius: 16 }} />;
  }

  return (
    <View style={{ height, borderRadius: 16, overflow: 'hidden', marginBottom: 16, borderWidth: selectMode ? 2 : 1, borderColor: selectMode ? tokens.route.center : tokens.base.roadEdge }}>
      <div ref={containerRef} style={{ width: '100%', height: '100%' }} />
    </View>
  );
}
