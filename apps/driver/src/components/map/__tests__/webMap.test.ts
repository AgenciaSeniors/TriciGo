// The preview in a browser and the review sheet draw the same layers as the phone.
import { describe, expect, it } from 'vitest';
import { MAP_THEME, mapBasePaint, type MapThemeName } from '@tricigo/utils';
import { measureRoute } from '../routeGeometry';
import { drawDriverMap, viewOnWeb, webCamera, type DriverPicture, type WebMapHandle } from '../webMap';

const RIDE = [{ latitude: 23.13, longitude: -82.36 }, { latitude: 23.13, longitude: -82.35 }];

function fakeGl(theme: MapThemeName) {
  const paint = new Map<string, Record<string, unknown>>(mapBasePaint(theme).map(({ id }) => [id, {}]));
  const sources = new Map<string, { data: object; setData: (data: object) => void }>();
  const added: { id: string; before?: string }[] = [];
  const map: WebMapHandle = {
    getLayer: (id) => paint.get(id),
    addLayer(layer, before) {
      const { id, paint: given, source } = layer as { id: string; paint: Record<string, unknown>; source: string };
      if (paint.has(id)) throw new Error(`Layer "${id}" already exists`);
      if (source !== 'composite' && !sources.has(source)) throw new Error(`There is no source "${source}"`);
      paint.set(id, { ...given });
      added.push({ id, before });
    },
    setPaintProperty(id, name, value) {
      if (!paint.has(id)) throw new Error(`There is no layer "${id}"`);
      paint.get(id)![name] = value;
    },
    getSource: (id) => sources.get(id),
    addSource(id, source) {
      const known = { data: (source as { data: object }).data, setData(data: object) { known.data = data; } };
      sources.set(id, known);
    },
  };
  return { map, paint, sources, added };
}

const picture = (theme: MapThemeName, over: Partial<DriverPicture> = {}): DriverPicture => ({
  theme,
  route: measureRoute(RIDE, 'navigation'),
  drivenM: 0,
  pickup: RIDE[0]!,
  dropoff: RIDE[1]!,
  vehicle: { coordinate: RIDE[0]!, heading: 90 },
  vehicleType: 'moto',
  nearby: [],
  demand: [],
  ...over,
});

describe('the map in a browser', () => {
  it.each(['light', 'dark'] as const)('has the base in the brand\'s colours and the vehicle on top, in %s', (theme) => {
    const gl = fakeGl(theme);
    drawDriverMap(gl.map, picture(theme));
    for (const { id, paint } of mapBasePaint(theme)) expect(gl.paint.get(id)).toEqual(paint);
    expect(gl.added[0]).toEqual({ id: 'driver-buildings', before: 'road-label-simple' });
    expect(gl.added).toContainEqual({ id: 'driver-route-a-casing', before: 'road-label-simple' });
    expect(gl.added.at(-1)).toEqual({ id: 'driver-vehicle-icon', before: undefined });
    expect(gl.paint.get('driver-route-a-solid')).toMatchObject({ 'line-color': MAP_THEME[theme].route.center, 'line-opacity': 1 });
  });

  it('draws the next picture over the same layers', () => {
    const gl = fakeGl('light');
    drawDriverMap(gl.map, picture('light'));
    const count = gl.added.length;
    drawDriverMap(gl.map, picture('light', { drivenM: 500, vehicle: { coordinate: RIDE[1]!, heading: 0 } }));
    expect(gl.added).toHaveLength(count);
    for (const stroke of ['casing', 'solid']) expect((gl.paint.get(`driver-route-a-${stroke}`)!['line-trim-offset'] as number[])[1]).toBeCloseTo(0.49, 1);
    expect(gl.sources.get('driver-vehicle')!.data).toMatchObject({ geometry: { coordinates: [-82.35, 23.13] } });
    drawDriverMap(gl.map, picture('light', { route: null }));
    expect(gl.paint.get('driver-route-a-casing')!['line-opacity']).toBe(0);
  });

  it('sends a route once: only what is cut from it moves with the vehicle', () => {
    const gl = fakeGl('light');
    const first = picture('light');
    drawDriverMap(gl.map, first);
    const sent = gl.sources.get('driver-route')!.data;
    for (let drivenM = 10; drivenM < 100; drivenM += 10) drawDriverMap(gl.map, { ...first, drivenM });
    expect(gl.sources.get('driver-route')!.data).toBe(sent);
    drawDriverMap(gl.map, { ...first, route: measureRoute([...RIDE].reverse(), 'navigation') });
    expect(gl.sources.get('driver-route')!.data).not.toBe(sent);
    const icon = () => (gl.sources.get('driver-vehicle')!.data as { properties: { icon?: string } }).properties.icon;
    const moto = icon();
    drawDriverMap(gl.map, { ...first, vehicleType: 'triciclo' });
    expect(icon(), 'the type arrives after the vehicle').not.toBe(moto);
  });

  it('says what it shows in the words the camera is told', () => {
    const map = { getCenter: () => ({ lng: -82.39, lat: 23.12 }), getZoom: () => 13.4, getBearing: () => 37, getPitch: () => 12 };
    expect(webCamera(viewOnWeb(map))).toEqual({ center: [-82.39, 23.12], zoom: 13.4, bearing: 37, pitch: 12 });
  });

  it('gives the camera the same order in the other library\'s words, without what is not said', () => {
    expect(webCamera({ centerCoordinate: [-82, 23], pitch: 45, padding: { paddingTop: 1, paddingRight: 2, paddingBottom: 3, paddingLeft: 4 }, animationMode: 'easeTo', animationDuration: 800 }))
      .toEqual({ center: [-82, 23], pitch: 45, padding: { top: 1, right: 2, bottom: 3, left: 4 }, duration: 800 });
  });
});
