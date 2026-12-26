// ============================================================
// Every image the rider's map names is one it registered (TG-8).
//
// mapMarkerImages.test.tsx checks the registry against the shared list; this
// one renders the map with each vehicle, near the rider and driving the ride,
// and reads the names its layers really ask for. An unregistered name draws
// nothing and logs nothing: the vehicle is just not there.
//
// @rnmapbox/maps (native) is a stand-in that draws its layers as DOM nodes, as
// in motoDeportivaMarker.test.tsx.
// ============================================================

import { act, createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { MAP_VEHICLES, rideDriverMarkerType, serviceMarkerType, vehicleMarkerImage } from '@tricigo/utils';
import type { NearbyVehicle, SearchingDriverPresence, ServiceTypeSlug, VehicleType } from '@tricigo/types';

const mapbox = vi.hoisted(() => ({ finishStyle: undefined as undefined | (() => void) }));

vi.mock('@/lib/mapbox', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const Nothing = () => null;
  const parts: Record<string, unknown> = {
    MapView: ({ children, onDidFinishLoadingStyle }: { children?: ReactNode; onDidFinishLoadingStyle?: () => void }) => {
      mapbox.finishStyle = onDidFinishLoadingStyle;
      return createElement('div', null, children);
    },
    ShapeSource: ({ id, shape, children }: { id: string; shape?: unknown; children?: ReactNode }) =>
      createElement('div', { 'data-source': id, 'data-shape': JSON.stringify(shape ?? null) }, children),
    SymbolLayer: ({ id, style }: { id: string; style?: Record<string, unknown> }) =>
      createElement('i', { 'data-symbols': id, 'data-image': JSON.stringify(style?.iconImage ?? null) }),
    Images: ({ images }: { images?: Record<string, unknown> }) =>
      createElement('i', { 'data-images': JSON.stringify(Object.keys(images ?? {})) }),
    StyleURL: {},
  };
  const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });
  return { ...original, getMapboxGL: () => MapboxGL, ensureMapboxToken: () => undefined };
});

import { RideMapView } from '@/components/RideMapView';
import { MAP_PIN_IMAGES } from '@/components/map/mapPins';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };

type Feature = { properties?: { icon?: string } };

/** Every image a symbol layer asks for: a fixed name, or the `icon` of each of its points. */
function imagesAskedFor(): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-symbols]')).flatMap((layer) => {
    const image = JSON.parse(layer.dataset.image ?? 'null') as string | [string, string] | null;
    if (typeof image === 'string') return [image];
    // The places of the map name icons of Mapbox's own style, by an expression.
    if (image?.[0] !== 'get' || image[1] !== 'icon') return [];
    const shape = JSON.parse(layer.closest<HTMLElement>('[data-source]')?.dataset.shape ?? 'null') as
      | (Feature & { features?: Feature[] })
      | null;
    return (shape?.features ?? [shape]).map((feature) => feature?.properties?.icon ?? 'no icon');
  });
}

/** Without the pins and the dot of the rider, which are pictures of the same map. */
const vehiclesAskedFor = () => imagesAskedFor().filter((image) => !(image in MAP_PIN_IMAGES));

const registered = () =>
  JSON.parse(document.querySelector<HTMLElement>('[data-images]')?.dataset.images ?? '[]') as string[];

async function renderMap(props: Record<string, unknown>) {
  await renderScreen(RideMapView, { pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, ...props } as never);
  await act(async () => mapbox.finishStyle?.());
}

const near = (vehicle_type: string, i: number): NearbyVehicle => ({
  driver_profile_id: `driver-${i}`,
  latitude: 23.13 + i / 1000,
  longitude: -82.36,
  heading: 45 * i,
  vehicle_type: vehicle_type as VehicleType,
  custom_per_km_rate_cup: null,
});

beforeEach(() => {
  mapbox.finishStyle = undefined;
});

describe('the images the rider map names', () => {
  it('the vehicles nearby: each one with its own, all registered', async () => {
    await renderMap({ nearbyVehicles: MAP_VEHICLES.map(near) });
    // They come in with their animation, a frame after the map.
    await waitFor(() => expect(vehiclesAskedFor()).toEqual(MAP_VEHICLES.map(vehicleMarkerImage)));
    expect(registered()).toEqual(expect.arrayContaining(imagesAskedFor()));
  });

  it('a nearby vehicle of a type this version does not know is still drawn', async () => {
    await renderMap({ nearbyVehicles: [near('camion', 1)] });
    await waitFor(() => expect(vehiclesAskedFor()).toHaveLength(1));
    expect(registered()).toEqual(expect.arrayContaining(imagesAskedFor()));
  });

  it('the driver of the ride, for every service and every vehicle', async () => {
    const services: ServiceTypeSlug[] = [
      'triciclo_basico', 'triciclo_premium', 'triciclo_cargo', 'moto_standard', 'moto_deportiva',
      'auto_standard', 'auto_confort', 'bicicleta_envio', 'mensajeria',
    ];
    const types = new Set([
      ...services.map(serviceMarkerType),
      ...services.flatMap((service) => MAP_VEHICLES.map((vehicle) => rideDriverMarkerType(service, vehicle))),
      'camion',
      undefined,
    ]);
    for (const vehicleType of types) {
      const screen = await renderScreen(RideMapView, {
        pickupLocation: CAPITOLIO,
        dropoffLocation: HOTEL_NACIONAL,
        driverLocation: COPPELIA,
        rideStatus: 'driver_en_route',
        vehicleType,
      } as never);
      await act(async () => mapbox.finishStyle?.());
      expect(vehiclesAskedFor().length, String(vehicleType)).toBe(vehicleType === 'moto_deportiva' ? 2 : 1);
      expect(registered(), String(vehicleType)).toEqual(expect.arrayContaining(imagesAskedFor()));
      await screen.unmount();
    }
  });

  it('the pilots reviewing a Moto Deportiva ride', async () => {
    const pilot: SearchingDriverPresence = {
      driverId: 'p1', name: 'Piloto', avatarUrl: null, vehicleType: 'moto', rating: 4.9, location: COPPELIA, joinedAt: 0,
    };
    await renderMap({ vehicleType: 'moto_deportiva', searchingDrivers: [pilot], acceptedDriverId: null });
    expect(vehiclesAskedFor()).toHaveLength(2);
    expect(registered()).toEqual(expect.arrayContaining(imagesAskedFor()));
  });
});
