// ============================================================
// The Mapbox logo and the attribution on the driver's map in a browser (TG-8): the preview of the app.
// mapbox-gl is a stand-in that keeps where each control was put.
// ============================================================

import { createRequire } from 'node:module';
import { act, createElement, type ComponentType } from 'react';
import { Dimensions, Platform } from 'react-native';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';

vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: vi.fn() }) }));

class FakeAttribution { options: unknown; constructor(options: unknown) { this.options = options; } }
const maps: FakeMap[] = [];
/** Whatever the page asks of the map that has nothing to do with the corner. */
class FakeMap {
  options: Record<string, unknown>;
  controls: Array<{ control: unknown; position?: string }> = [];
  handlers = new Map<string, (e?: unknown) => void>();
  corner = document.createElement('div');
  constructor(options: Record<string, unknown>) {
    this.options = options;
    this.corner.className = `mapboxgl-ctrl-${String(options.logoPosition)}`;
    (options.container as HTMLElement).appendChild(this.corner);
    maps.push(this);
    return new Proxy(this, { get: (map, key) => (key in map ? map[key as keyof FakeMap] : () => undefined) });
  }
  getContainer() { return this.options.container; }
  addControl(control: unknown, position?: string) { this.controls.push({ control, position }); }
  on(name: string, handler: (e?: unknown) => void) { this.handlers.set(name, handler); }
}

const realOS = Platform.OS;
let restore: () => void;
let RideMapView: ComponentType<Record<string, unknown>>;
beforeAll(async () => {
  Object.assign(Platform, { OS: 'web' });
  process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test';
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 1280, height: 800, scale: 1, fontScale: 1 });
  const sdk = createRequire(import.meta.url)('mapbox-gl');
  const { Map: RealMap, Marker, AttributionControl, accessToken } = sdk;
  restore = () => Object.assign(sdk, { Map: RealMap, Marker, AttributionControl, accessToken });
  Object.assign(sdk, { Map: FakeMap, AttributionControl: FakeAttribution, Marker: class { setLngLat() { return this; } addTo() { return this; } remove() {} } });
  RideMapView = (await import('@/components/RideMapView')).RideMapView as never;
});
afterAll(() => {
  Object.assign(Platform, { OS: realOS });
  restore();
  vi.restoreAllMocks();
});

it('has both in one row, over the panel and the tab bar', async () => {
  await renderScreen(() => createElement(RideMapView, {
    height: 800, driverLocation: { latitude: 23.1352, longitude: -82.3597 }, recenterBottom: 376, ornamentCovers: { mapHeight: 800, top: 82, bottom: 364 },
  }));
  const map = await waitFor(() => {
    if (!maps.length) throw new Error('no map');
    return maps.at(-1)!;
  });
  expect(map.options).toMatchObject({ logoPosition: 'bottom-left', attributionControl: false });
  expect(map.controls).toEqual([{ control: expect.objectContaining({ options: { compact: true } }), position: 'bottom-left' }]);
  await act(async () => map.handlers.get('style.load')!());
  expect(map.corner.style).toMatchObject({ display: 'flex', bottom: '364px' });
});
