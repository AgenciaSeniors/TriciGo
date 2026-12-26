// ============================================================
// How the web draws a route (TG-8): Go Orange over a dark casing, both opaque.
//
// The casing keeps the line apart from a white street and from the sun; the
// orange alone gives 3:1 on the light map. The driver's way to the pickup is
// dashed over a casing that is not, so it reads as one line and not as pieces.
// Colours, widths and dashes come from packages/utils/src/mapBrand.ts.
// ============================================================

import type mapboxgl from 'mapbox-gl';
import type { LineLayerSpecification } from 'mapbox-gl';
import { MAP_THEME, routeDashArray, type GeoPoint, type MapThemeName, type RouteStroke } from '@tricigo/utils';

export type RouteData = GeoJSON.Feature<GeoJSON.LineString> | GeoJSON.FeatureCollection<never>;

/** The ids of the two layers of a route source. */
export const casingLayerId = (source: string) => `${source}-casing`;
export const centerLayerId = (source: string) => `${source}-line`;

/** A line through the points, or nothing: a line needs two. */
export function routeData(points: readonly GeoPoint[]): RouteData {
  if (points.length < 2) return { type: 'FeatureCollection', features: [] };
  return {
    type: 'Feature',
    properties: {},
    geometry: { type: 'LineString', coordinates: points.map((p) => [p.longitude, p.latitude]) },
  };
}

/** The casing and the orange line of a source, in the order they are drawn. */
export function routeLayers(source: string, stroke: RouteStroke, theme: MapThemeName): LineLayerSpecification[] {
  const { center, casing } = MAP_THEME[theme].route;
  const dash = routeDashArray(stroke);
  return [
    {
      id: casingLayerId(source),
      type: 'line',
      source,
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': casing, 'line-width': stroke.casing, 'line-opacity': 1 },
    },
    {
      id: centerLayerId(source),
      type: 'line',
      source,
      // A round cap adds half a width to both ends of every dash: 8 on and 6 off
      // became 12 and 2, almost a solid line.
      layout: { 'line-cap': dash ? 'butt' : 'round', 'line-join': 'round' },
      paint: {
        'line-color': center,
        'line-width': stroke.width,
        'line-opacity': 1,
        ...(dash ? { 'line-dasharray': dash } : {}),
      },
    },
  ];
}

type RouteMap = Pick<mapboxgl.Map, 'getSource' | 'addSource' | 'getLayer' | 'addLayer' | 'setPaintProperty'>;

export function addRoute(map: RouteMap, source: string, stroke: RouteStroke, theme: MapThemeName): void {
  if (!map.getSource(source)) map.addSource(source, { type: 'geojson', data: routeData([]) });
  for (const layer of routeLayers(source, stroke, theme)) if (!map.getLayer(layer.id)) map.addLayer(layer);
}

/** The route in another theme or phase of the trip. The dashes of a source never change. */
export function paintRoute(map: RouteMap, source: string, stroke: RouteStroke, theme: MapThemeName): void {
  for (const { id, paint } of routeLayers(source, stroke, theme)) {
    if (!map.getLayer(id)) continue;
    map.setPaintProperty(id, 'line-color', paint!['line-color']!);
    map.setPaintProperty(id, 'line-width', paint!['line-width']!);
  }
}
