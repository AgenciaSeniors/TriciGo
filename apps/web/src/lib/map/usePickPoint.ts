import { useEffect, useRef } from 'react';
import type mapboxgl from 'mapbox-gl';

/**
 * A map where the rider chooses a point (TG-8): with a tap, or with the
 * keyboard, moving the map with the arrows and pressing Enter to take its
 * middle, where a cross shows (.map-frame--pick in map.css).
 */
export function usePickPoint(map: mapboxgl.Map | null, onPick: ((latitude: number, longitude: number) => void) | undefined): void {
  const pick = useRef(onPick);
  pick.current = onPick;
  const active = !!onPick;

  useEffect(() => {
    if (!map || !active) return;
    const canvas = map.getCanvas();
    const onClick = (e: mapboxgl.MapMouseEvent) => pick.current?.(e.lngLat.lat, e.lngLat.lng);
    const onKeyDown = (e: KeyboardEvent) => {
      // A key held down is one press: it can be the one that brought the focus here.
      if (e.key !== 'Enter' || e.repeat) return;
      e.preventDefault();
      const { lat, lng } = map.getCenter();
      pick.current?.(lat, lng);
    };
    canvas.style.cursor = 'crosshair';
    map.on('click', onClick);
    canvas.addEventListener('keydown', onKeyDown);
    return () => {
      canvas.style.cursor = '';
      map.off('click', onClick);
      canvas.removeEventListener('keydown', onKeyDown);
    };
  }, [map, active]);
}
