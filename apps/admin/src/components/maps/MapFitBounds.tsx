'use client';

import { useEffect, useRef } from 'react';
import { useMap } from 'react-leaflet';
import { parsePostgisPoint, type PostgisPoint } from '@tricigo/api';

export function validMapPoints(points: readonly PostgisPoint[]): PostgisPoint[] {
  const unique = new Map<string, PostgisPoint>();
  for (const raw of points) {
    const point = parsePostgisPoint(raw);
    if (point) unique.set(`${point.latitude}:${point.longitude}`, point);
  }
  return [...unique.values()];
}

/** Fit on first available points and explicit view changes, preserving ordinary polling pans. */
export default function MapFitBounds({ points, fitKey }: { points: readonly PostgisPoint[]; fitKey: string | number }) {
  const map = useMap();
  const framed = useRef<{ key: string | number; map: typeof map; done: boolean } | null>(null);
  useEffect(() => {
    if (framed.current?.key !== fitKey || framed.current.map !== map) framed.current = { key: fitKey, map, done: false };
    if (framed.current.done) return;
    const valid = validMapPoints(points);
    if (!valid.length) return;
    const coordinates = valid.map(p => [p.latitude, p.longitude] as [number, number]);
    if (coordinates.length === 1) map.setView(coordinates[0]!, 14);
    else map.fitBounds(coordinates, { padding: [32, 32], maxZoom: 15 });
    framed.current.done = true;
  }, [map, points, fitKey]);
  return null;
}
