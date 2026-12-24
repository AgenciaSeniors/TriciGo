// The vehicles near the rider on the booking map (TG-8). Mapbox GL draws nothing,
// and says nothing, for an image nobody added, and it takes an <img> at its width ×
// height: the markers are as narrow as each vehicle, so a fixed square would flatten
// them. A fake map records the images it gets; the <img> reads the real file.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { MAP_VEHICLES } from '@tricigo/utils';
import type { NearbyVehicle } from '@tricigo/types';

type Img = { width: number; height: number; naturalWidth: number; naturalHeight: number };
const gl = vi.hoisted(() => ({
  /** Every image the map got, with the pixels it has for each px on screen. */
  images: new Map<string, { image: unknown; pixelRatio: number }>(),
  vehicles: [] as string[],
}));

vi.mock('mapbox-gl/dist/mapbox-gl.css', () => ({}));
vi.mock('mapbox-gl', () => {
  const source = {
    setData: (d: { features?: { properties?: { icon?: string } }[] }) => {
      const icons = (d.features ?? []).flatMap((f) => (f.properties?.icon ? [f.properties.icon] : []));
      if (icons.length) gl.vehicles = icons;
    },
  };
  class FakeMap {
    sources = new Set<string>();
    addControl() {} addLayer() {} off() {} remove() {} flyTo() {} setPaintProperty() {} fitBounds() {}
    addSource(id: string) { this.sources.add(id); }
    getSource(id: string) { return this.sources.has(id) ? source : undefined; }
    addImage(name: string, image: unknown, { pixelRatio = 1 } = {}) { gl.images.set(name, { image, pixelRatio }); }
    hasImage(name: string) { return gl.images.has(name); }
    getLayer() { return undefined; }
    getCenter() { return { lat: 23.1, lng: -82.3 }; }
    on(event: string, cb: () => void) { if (event === 'load') setTimeout(cb, 0); }
  }
  class Marker { setLngLat() { return this; } addTo() { return this; } remove() {} }
  class LngLatBounds { extend() {} }
  class Control {}
  return { default: { supported: () => true, Map: FakeMap, Marker, LngLatBounds, NavigationControl: Control, AttributionControl: Control, accessToken: '' } };
});
vi.mock('@/config/mapbox', () => ({ MAPBOX_TOKEN: 'pk.test', HAS_MAPBOX_TOKEN: true }));

import BookingMap, { type BookingMapProps } from '@/app/book/BookingMap';

const PUBLIC = join(__dirname, '..', '..', '..', 'public');

/** An <img> as a browser measures it: its attributes, or the size of the file. jsdom loads none. */
class FileImage {
  crossOrigin = '';
  naturalWidth = 0;
  naturalHeight = 0;
  onload: (() => void) | null = null;
  constructor(private attributeWidth?: number, private attributeHeight?: number) {}
  get width() { return this.attributeWidth ?? this.naturalWidth; }
  set width(value: number) { this.attributeWidth = value; }
  get height() { return this.attributeHeight ?? this.naturalHeight; }
  set height(value: number) { this.attributeHeight = value; }
  set src(url: string) {
    const png = readFileSync(join(PUBLIC, ...url.split('/').filter(Boolean)));
    this.naturalWidth = png.readUInt32BE(16);
    this.naturalHeight = png.readUInt32BE(20);
    queueMicrotask(() => this.onload?.());
  }
}

const at = (label: string, latitude: number, longitude: number) => ({ label, address: label, latitude, longitude });
const noop = () => undefined;
const VEHICLE_TYPES: NearbyVehicle['vehicle_type'][] = ['triciclo', 'moto', 'auto', 'confort', 'bicicleta'];
const PROPS: BookingMapProps = {
  pickup: at('A', 23.13, -82.35), dropoff: at('B', 23.14, -82.38),
  userLocation: null, onSetPickup: noop, onSetDropoff: noop, onRequestLocation: noop, onConfirmLocation: noop,
  locationLoading: false, locationError: null, selectionStep: 'done', pickupAddress: null, dropoffAddress: null,
  centerAddress: null, centerAddressLoading: false, flyToTarget: null, routeCoords: null, routeLoading: false,
  nearbyVehicles: VEHICLE_TYPES.map((vehicle_type, i) => ({
    driver_profile_id: `d${i}`, latitude: 23.13, longitude: -82.36, heading: 90, vehicle_type, custom_per_km_rate_cup: null,
  })),
};

beforeEach(() => {
  gl.images.clear();
  gl.vehicles = [];
  vi.stubGlobal('Image', FileImage);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('BookingMap: the vehicles nearby', () => {
  it('adds the marker of every vehicle, and names only markers it added', async () => {
    await renderScreen(BookingMap, PROPS);
    await waitFor(() => expect([...gl.images.keys()].sort()).toEqual(MAP_VEHICLES.map((v) => `vehicle-${v}`).sort()));
    expect(gl.vehicles).toHaveLength(VEHICLE_TYPES.length);
    for (const icon of gl.vehicles) expect(gl.images.has(icon), icon).toBe(true);
  });

  it('hands each one over 80 px long and as narrow as it is, not stretched to a square', async () => {
    await renderScreen(BookingMap, PROPS);
    await waitFor(() => expect(gl.images.size).toBe(MAP_VEHICLES.length));
    for (const [name, { image, pixelRatio }] of gl.images) {
      const { width, height, naturalWidth, naturalHeight } = image as Img;
      expect(height / pixelRatio, name).toBeCloseTo(80, 5);
      expect(width / height, name).toBeCloseTo(naturalWidth / naturalHeight, 5);
    }
  });
});
