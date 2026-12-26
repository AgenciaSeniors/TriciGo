// ============================================================
// The vehicle images of the driver's map (TG-8).
//
// A Mapbox SymbolLayer that names an image the map never registered draws
// nothing and logs nothing. The registry has to hold the one list of vehicles in
// @tricigo/utils, which the rider's map shares, and the map must ask only for
// names in it: for the driver, and for every other driver nearby.
//
// @rnmapbox/maps (native) is a stand-in that draws its layers as DOM nodes.
// `.test.tsx` on purpose: the screens project is the one that turns
// `require('….png')` into an asset object.
// ============================================================

import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_VEHICLES, vehicleMarkerImage } from '@tricigo/utils';
import type { NearbyVehicle, VehicleType } from '@tricigo/types';

// With no token the map waits 2.5 s before it draws. RideMapView reads it as it loads.
vi.hoisted(() => { process.env.EXPO_PUBLIC_MAPBOX_TOKEN = 'pk.test'; });

vi.mock('@/lib/nativeMapbox', () => {
  const Nothing = () => null;
  const parts: Record<string, unknown> = {
    setAccessToken: () => undefined,
    setTelemetryEnabled: () => undefined,
    MapView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    ShapeSource: ({ id, shape, children }: { id: string; shape?: unknown; children?: ReactNode }) =>
      createElement('div', { 'data-source': id, 'data-shape': JSON.stringify(shape ?? null) }, children),
    SymbolLayer: ({ id, style }: { id: string; style?: Record<string, unknown> }) =>
      createElement('i', { 'data-symbols': id, 'data-image': JSON.stringify(style?.iconImage ?? null) }),
    CircleLayer: ({ id }: { id: string }) => createElement('i', { 'data-circles': id }),
    Images: ({ images }: { images?: Record<string, unknown> }) =>
      createElement('i', { 'data-images': JSON.stringify(images ?? {}) }),
    StyleURL: {},
  };
  const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });
  return { loadNativeMapbox: () => MapboxGL };
});
vi.mock('@/hooks/useMapboxReady', () => ({ useMapboxReady: () => ({ ready: true, error: null, retry: () => undefined }) }));

import { RideMapView } from '../RideMapView';
import { MAP_MARKER_IMAGES } from '../mapMarkerImages';
import { NEARBY_LAYER, OWN_VEHICLE_LAYER, puckLayer } from '../map/mapLayers';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const uri = (asset: unknown) => (asset as { uri: string }).uri;

const near = (vehicle_type: string, i: number): NearbyVehicle => ({
  driver_profile_id: `driver-${i}`,
  latitude: 23.13 + i / 1000,
  longitude: -82.36,
  heading: 45 * i,
  vehicle_type: vehicle_type as VehicleType,
  custom_per_km_rate_cup: null,
});

/** Every image on the map. The pin of the destination is registered on its own. */
const registered = (): Record<string, unknown> =>
  Object.assign({}, ...[...document.querySelectorAll<HTMLElement>('[data-images]')].map((el) => JSON.parse(el.dataset.images!)));

type Feature = { properties?: { icon?: string } };

/** The images a symbol layer asks for: the `icon` of each point of its source. */
function imagesAskedFor(layerId: string): string[] {
  const layer = document.querySelector<HTMLElement>(`[data-symbols="${layerId}"]`);
  if (!layer) return [];
  expect(JSON.parse(layer.dataset.image ?? 'null')).toEqual(['get', 'icon']);
  const shape = JSON.parse(layer.closest<HTMLElement>('[data-source]')?.dataset.shape ?? 'null') as Feature & { features?: Feature[] };
  // A driver whose vehicle is not known is a point with no `icon`: the layer filters it out.
  return (shape.features ?? [shape]).flatMap((feature) => feature.properties?.icon ?? []);
}

describe('driver map marker images', () => {
  it('registers every vehicle of the shared list, and nothing else', () => {
    expect(Object.keys(MAP_MARKER_IMAGES).sort()).toEqual(MAP_VEHICLES.map(vehicleMarkerImage).sort());
  });

  it('registers each name with its own vehicle, and the auto with the almendrón (BUG-218)', () => {
    for (const vehicle of MAP_VEHICLES) {
      const png = vehicle === 'auto' ? 'auto_clasico' : vehicle;
      expect(uri(MAP_MARKER_IMAGES[vehicleMarkerImage(vehicle)])).toMatch(new RegExp(`/vehicles/markers/${png}\\.png$`));
    }
  });

  it('the map registers all of them', async () => {
    await renderScreen(RideMapView, { driverLocation: CAPITOLIO });
    expect(registered()).toMatchObject(MAP_MARKER_IMAGES);
  });

  it('draws the driver with the image of their vehicle', async () => {
    for (const vehicle of MAP_VEHICLES) {
      const screen = await renderScreen(RideMapView, { driverLocation: CAPITOLIO, vehicleType: vehicle });
      expect(imagesAskedFor(OWN_VEHICLE_LAYER.id), vehicle).toEqual([vehicleMarkerImage(vehicle)]);
      expect(registered(), vehicle).toHaveProperty([vehicleMarkerImage(vehicle)]);
      await screen.unmount();
    }
  });

  it('draws the neutral puck for a driver whose vehicle is unknown or missing, never another vehicle', async () => {
    for (const vehicleType of ['camion', undefined]) {
      const screen = await renderScreen(RideMapView, { driverLocation: CAPITOLIO, vehicleType });
      expect(imagesAskedFor(OWN_VEHICLE_LAYER.id), String(vehicleType)).toEqual([]);
      expect(document.querySelector(`[data-circles="${puckLayer('light').id}"]`), String(vehicleType)).not.toBeNull();
      await screen.unmount();
    }
  });

  it('draws every other driver nearby, also one of a type this version does not know', async () => {
    await renderScreen(RideMapView, { driverLocation: CAPITOLIO, nearbyDrivers: [...MAP_VEHICLES, 'camion'].map(near) });
    const asked = imagesAskedFor(NEARBY_LAYER.id);
    expect(asked.slice(0, MAP_VEHICLES.length)).toEqual(MAP_VEHICLES.map(vehicleMarkerImage));
    expect(asked).toHaveLength(MAP_VEHICLES.length + 1);
    for (const image of asked) expect(registered()).toHaveProperty([String(image)]);
  });
});
