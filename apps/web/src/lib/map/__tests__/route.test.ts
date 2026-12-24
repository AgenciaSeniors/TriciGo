// The routes and the vehicles of the web's maps in the colours of the brand, in
// both themes, checked with Mapbox's own validator (TG-8): a layer it does not
// understand is not drawn, and the console is the only one that says so.

import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { MAP_ROUTE, MAP_THEME, type MapThemeName } from '@tricigo/utils';
import { driverGlowLayer, DRIVER_GLOW_SOURCE_ID } from '../../driverMarkerGlow';
import { NEARBY_VEHICLES_LAYER } from '../nearbyVehicles';
import { addRoute, casingLayerId, centerLayerId, paintRoute, routeData, routeLayers } from '../route';

const { validate } = createRequire(import.meta.url)('mapbox-gl/dist/style-spec/index.cjs') as typeof import('mapbox-gl/dist/style-spec');
const THEMES: MapThemeName[] = ['light', 'dark'];
const empty = { type: 'geojson' as const, data: { type: 'FeatureCollection' as const, features: [] } };

describe.each(THEMES)('%s: the route', (theme) => {
  const { center, casing } = MAP_THEME[theme].route;

  it('is the orange line over a wider dark casing, both opaque', () => {
    const [under, over] = routeLayers('route', MAP_ROUTE.active, theme);
    expect(under).toMatchObject({ id: casingLayerId('route'), paint: { 'line-color': casing, 'line-width': 9, 'line-opacity': 1 } });
    expect(over).toMatchObject({ id: centerLayerId('route'), paint: { 'line-color': center, 'line-width': 6, 'line-opacity': 1 } });
    expect(over!.paint).not.toHaveProperty('line-dasharray');
  });

  it("the driver's way to the pickup is dashed over a casing that is not", () => {
    const [under, over] = routeLayers('approach', MAP_ROUTE.approach, theme);
    expect(under!.paint).not.toHaveProperty('line-dasharray');
    // 8 points on and 6 off, in widths of a line of 4. A round cap would fill the gaps.
    expect(over!.paint!['line-dasharray']).toEqual([2, 1.5]);
    expect(over!.layout!['line-cap']).toBe('butt');
  });

  it('every layer the maps add is one Mapbox understands', () => {
    const style = {
      version: 8,
      glyphs: 'mapbox://fonts/mapbox/{fontstack}/{range}.pbf',
      sprite: 'mapbox://sprites/mapbox/light-v11',
      sources: { route: empty, 'approach-route': empty, 'nearby-vehicles': empty, [DRIVER_GLOW_SOURCE_ID]: empty },
      layers: [
        ...routeLayers('route', MAP_ROUTE.active, theme),
        ...routeLayers('approach-route', MAP_ROUTE.approach, theme),
        NEARBY_VEHICLES_LAYER,
        driverGlowLayer('moto_deportiva', true).layer,
      ],
    };
    expect(validate(style as never).map((e) => e.message)).toEqual([]);
  });
});

it('a line needs two points', () => {
  const at = { latitude: 23.13, longitude: -82.38 };
  expect(routeData([])).toEqual({ type: 'FeatureCollection', features: [] });
  expect(routeData([at])).toEqual({ type: 'FeatureCollection', features: [] });
  expect(routeData([at, { latitude: 23.14, longitude: -82.37 }])).toMatchObject({
    geometry: { coordinates: [[-82.38, 23.13], [-82.37, 23.14]] },
  });
});

it('a route is added once, and painted again for another theme and another phase of the ride', () => {
  const layers: { id: string; paint: Record<string, unknown> }[] = [];
  const sources = new Set<string>();
  const map = {
    getSource: (id: string) => (sources.has(id) ? {} : undefined),
    addSource: (id: string) => { sources.add(id); },
    getLayer: (id: string) => layers.find((l) => l.id === id),
    addLayer: (layer: never) => { layers.push(structuredClone(layer)); },
    setPaintProperty: (id: string, name: string, value: unknown) => { layers.find((l) => l.id === id)!.paint[name] = value; },
  } as never;
  addRoute(map, 'route', MAP_ROUTE.preview, 'light');
  addRoute(map, 'route', MAP_ROUTE.preview, 'light');
  expect(layers.map((l) => l.id)).toEqual(['route-casing', 'route-line']);
  paintRoute(map, 'route', MAP_ROUTE.active, 'dark');
  expect(layers.map((l) => [l.paint['line-color'], l.paint['line-width']])).toEqual([
    [MAP_THEME.dark.route.casing, MAP_ROUTE.active.casing],
    [MAP_THEME.dark.route.center, MAP_ROUTE.active.width],
  ]);
  // A map without the route yet has nothing to paint.
  expect(() => paintRoute(map, 'another', MAP_ROUTE.active, 'dark')).not.toThrow();
});
