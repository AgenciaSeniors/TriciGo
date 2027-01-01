// ============================================================
// The Mapbox logo and the attribution on the maps of the build for the web (TG-8). The real screens
// over a stand-in of mapbox-gl that keeps where each control was put.
// ============================================================

import { createRequire } from 'node:module';
import { createElement, type ComponentType } from 'react';
import { Platform } from 'react-native';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };

describe('the maps of the build for the web', () => {
  interface Added { control: unknown; position?: string }
  const maps: FakeMap[] = [];
  class FakeAttribution { options: unknown; constructor(options: unknown) { this.options = options; } }
  class FakeMap {
    options: Record<string, unknown>;
    controls: Added[] = [];
    corner = document.createElement('div');
    constructor(options: Record<string, unknown>) {
      this.options = options;
      this.corner.className = `mapboxgl-ctrl-${String(options.logoPosition)}`;
      (options.container as HTMLElement).appendChild(this.corner);
      maps.push(this);
    }
    getContainer() { return this.options.container; }
    addControl(control: unknown, position?: string) { this.controls.push({ control, position }); return this; }
    on() { return this; } off() { return this; } resize() {} remove() {} fitBounds() {} easeTo() {} flyTo() {} getCanvas() { return document.createElement('canvas'); }
  }
  const realOS = Platform.OS;
  let restore: () => void;
  let Ride: ComponentType<Record<string, unknown>>;
  let Saved: ComponentType<Record<string, unknown>>;
  beforeAll(async () => {
    Object.assign(Platform, { OS: 'web' });
    vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
    const sdk = createRequire(import.meta.url)('mapbox-gl');
    const { Map: RealMap, Marker, NavigationControl, AttributionControl, LngLatBounds, accessToken } = sdk;
    restore = () => Object.assign(sdk, { Map: RealMap, Marker, NavigationControl, AttributionControl, LngLatBounds, accessToken });
    Object.assign(sdk, {
      Map: FakeMap, AttributionControl: FakeAttribution, NavigationControl: class {},
      Marker: class { setLngLat() { return this; } addTo() { return this; } remove() {} }, LngLatBounds: class { extend() { return this; } },
    });
    Ride = (await import('@/components/RideMapView')).RideMapView as never;
    Saved = (await import('@/components/SavedLocationsMapWeb')).default as never;
  });
  afterAll(() => {
    Object.assign(Platform, { OS: realOS });
    restore();
    vi.unstubAllEnvs();
  });
  beforeEach(() => { maps.length = 0; });

  /** The logo, and the compact attribution next to it. */
  function expectBothIn(corner: string) {
    const map = maps.at(-1)!;
    expect(map.options).toMatchObject({ logoPosition: corner, attributionControl: false });
    const credits = map.controls.filter(({ control }) => control instanceof FakeAttribution);
    expect(credits).toEqual([{ control: expect.objectContaining({ options: { compact: true } }), position: corner }]);
    return map;
  }

  it('the ride, its detail and the search: at the top, where nothing is drawn over the map', async () => {
    await renderScreen(() => createElement(Ride, { height: 180, pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, bottomOverlay: 90 }));
    const map = expectBothIn('top-left');
    // Side by side: one row is what is kept free.
    expect(map.corner.style.display).toBe('flex');
    expect(map.corner.style.top).toBe('0px');
  });

  it('under what the screen says that covers the top of the map', async () => {
    await renderScreen(() => createElement(Ride, { fullscreen: true, ornamentCovers: { mapHeight: 640, top: 120, bottom: 300 } }));
    expect(expectBothIn('top-left').corner.style.top).toBe('120px');
  });

  it('the saved places', async () => {
    await renderScreen(() => createElement(Saved, { locations: [] }));
    expectBothIn('bottom-left');
  });
});
