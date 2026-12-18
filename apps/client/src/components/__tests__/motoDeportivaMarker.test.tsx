// ============================================================
// The Moto Deportiva marker on the rider's map (TG-66), drawn for real.
//
// mapMarkerImages.test.tsx checks the helpers and the image registry; this file renders the two
// components that draw the marker, RideMapView and SearchingDriverMarkers, so a change that loses
// the glow layer, its place under the street labels, the size or the filter of the accepted pilot
// turns a test red.
//
// @rnmapbox/maps (native) is a stand-in that draws every layer and source as a DOM node carrying
// its props: `data-layer` (id), `data-below` (belowLayerID), `data-style`, `data-shape`. The order
// of the nodes is the order of the layers inside their source.
// ============================================================

import { act, createElement, useState, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID } from '@tricigo/utils';
import type { SearchingDriverPresence } from '@tricigo/types';

const mapbox = vi.hoisted(() => ({
  finishStyle: undefined as undefined | (() => void),
}));

vi.mock('@/lib/mapbox', async (importOriginal) => {
  const original = await importOriginal<Record<string, unknown>>();
  const Nothing = () => null;
  type LayerProps = { id: string; belowLayerID?: string; style?: Record<string, unknown> };
  const Layer = (kind: string) => ({ id, belowLayerID, style }: LayerProps) =>
    createElement('i', {
      'data-layer': id,
      'data-kind': kind,
      'data-below': belowLayerID ?? '',
      'data-style': JSON.stringify(style ?? {}),
    });
  const parts: Record<string, unknown> = {
    MapView: ({ children, onDidFinishLoadingStyle }: { children?: ReactNode; onDidFinishLoadingStyle?: () => void }) => {
      mapbox.finishStyle = onDidFinishLoadingStyle;
      return createElement('div', null, children);
    },
    ShapeSource: ({ id, shape, children }: { id: string; shape?: unknown; children?: ReactNode }) =>
      createElement('div', { 'data-source': id, 'data-shape': JSON.stringify(shape ?? null) }, children),
    SymbolLayer: Layer('symbol'),
    CircleLayer: Layer('circle'),
    Images: ({ images }: { images?: Record<string, unknown> }) =>
      createElement('i', { 'data-images': Object.keys(images ?? {}).join(',') }),
    PointAnnotation: ({ id }: { id: string }) => createElement('i', { 'data-annotation': id }),
    StyleURL: {},
  };
  const MapboxGL = new Proxy(parts, { get: (target, key: string) => (key in target ? target[key] : Nothing) });
  return { ...original, getMapboxGL: () => MapboxGL, ensureMapboxToken: () => undefined };
});

import { RideMapView } from '@/components/RideMapView';
import { SearchingDriverMarkers } from '@/components/SearchingDriverMarkers';

const GLOW_IMAGE = 'marker-glow-moto_deportiva';
const PLAIN_SIZE = 0.85;
const MOTO_DEPORTIVA_SIZE = 0.935; // 0.85 × 1.1

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };
const PLAZA = { latitude: 23.1225, longitude: -82.3859 };

function pilot(driverId: string, location: { latitude: number; longitude: number }): SearchingDriverPresence {
  return { driverId, name: `Piloto ${driverId}`, avatarUrl: null, vehicleType: 'moto', rating: 4.9, location, joinedAt: 0 };
}
const PILOTS = [pilot('p1', COPPELIA), pilot('p2', PLAZA)];

// ------------------------------------------------------------
// Reading what the stand-in drew
// ------------------------------------------------------------

const layer = (id: string) => document.querySelector<HTMLElement>(`[data-layer="${id}"]`);
const styleOf = (id: string): Record<string, unknown> => {
  const node = layer(id);
  if (!node) throw new Error(`layer ${id} is not on the map`);
  return JSON.parse(node.dataset.style ?? '{}') as Record<string, unknown>;
};
const belowOf = (id: string) => layer(id)?.dataset.below ?? null;
const layersIn = (sourceId: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(`[data-source="${sourceId}"] [data-layer]`)).map((n) => n.dataset.layer);

type Shape = {
  type: string;
  properties?: Record<string, unknown>;
  features?: Array<{ geometry: { coordinates: number[] } }>;
};
const shapeOf = (sourceId: string): Shape => {
  const node = document.querySelector<HTMLElement>(`[data-source="${sourceId}"]`);
  if (!node) throw new Error(`source ${sourceId} is not on the map`);
  return JSON.parse(node.dataset.shape ?? 'null') as Shape;
};
const registeredImages = () =>
  (document.querySelector<HTMLElement>('[data-images]')?.dataset.images ?? '').split(',');
/** The avatar markers of the drivers reviewing the ride (the pickup pin is an annotation too). */
const annotations = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-annotation^="searching-driver-"]')).map((n) => n.dataset.annotation);

const lngLat = (p: { latitude: number; longitude: number }) => [p.longitude, p.latitude];

/** What Mapbox does once the style has loaded: RideMapView opens its style gate. */
async function finishLoadingStyle() {
  expect(mapbox.finishStyle).toBeTypeOf('function');
  await act(async () => mapbox.finishStyle?.());
}

let setMapProps: (props: Record<string, unknown>) => Promise<void> = async () => undefined;

async function renderRideMap(initial: Record<string, unknown>) {
  let set: (props: Record<string, unknown>) => void = () => undefined;
  function Probe() {
    const [props, setProps] = useState(initial);
    set = setProps;
    return createElement(RideMapView, props as never);
  }
  await renderScreen(Probe);
  setMapProps = (props) => act(async () => set({ ...initial, ...props }));
}

beforeEach(() => {
  mapbox.finishStyle = undefined;
});

// ------------------------------------------------------------
// RideMapView: the driver of an accepted ride
// ------------------------------------------------------------

describe('RideMapView: the driver marker of a Moto Deportiva ride', () => {
  const trip = {
    pickupLocation: CAPITOLIO,
    dropoffLocation: HOTEL_NACIONAL,
    driverLocation: COPPELIA,
    rideStatus: 'driver_en_route',
    vehicleType: 'moto_deportiva',
  };

  it('draws the moto over the orange glow, and the glow sits under the street labels', async () => {
    await renderRideMap(trip);
    await finishLoadingStyle();

    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-moto');
    expect(styleOf('driver-marker-icon').iconImage).toEqual(['get', 'icon']);
    expect(styleOf('driver-marker-glow').iconImage).toBe(GLOW_IMAGE);
    expect(registeredImages()).toEqual(expect.arrayContaining(['marker-moto', GLOW_IMAGE]));

    // Under the lowest label layer of the style: under every street name and the route lines.
    expect(belowOf('driver-marker-glow')).toBe(MAP_STYLE_FIRST_LABEL_LAYER_ID);
    expect(belowOf('driver-marker-icon')).toBe('');
    // Same source, so the glow and the moto move together; the moto keeps its own layer.
    expect(layersIn('driver-marker-src')).toEqual(['driver-marker-icon', 'driver-marker-glow']);
  });

  it('draws the moto 10 % larger than a plain driver, the glow at the same size', async () => {
    await renderRideMap(trip);
    await finishLoadingStyle();
    expect(styleOf('driver-marker-icon').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
    expect(styleOf('driver-marker-glow').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
  });

  it('has no pulse ring: the glow marks the spot', async () => {
    await renderRideMap(trip);
    await finishLoadingStyle();
    expect(layer('driver-pulse-circle')).toBeNull();
    expect(document.querySelector('[data-source="driver-pulse-src"]')).toBeNull();
  });

  it('mounts the glow only once the style has loaded, and the moto never waits for it', async () => {
    await renderRideMap(trip);
    expect(layer('driver-marker-icon')).not.toBeNull();
    expect(layer('driver-marker-glow')).toBeNull();
    await finishLoadingStyle();
    expect(layer('driver-marker-glow')).not.toBeNull();
    expect(layer('driver-marker-icon')).not.toBeNull();
  });

  it('fades the glow with the moto', async () => {
    await renderRideMap({ ...trip, driverMarkerOpacity: 0.4 });
    await finishLoadingStyle();
    expect(styleOf('driver-marker-glow').iconOpacity).toBe(0.4);
  });
});

describe('RideMapView: the plain driver marker stays as it was', () => {
  it('a moto: its own image at the usual size, with the pulse ring and no glow', async () => {
    await renderRideMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      driverLocation: COPPELIA,
      rideStatus: 'driver_en_route',
      vehicleType: 'moto',
    });
    await finishLoadingStyle();

    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-moto');
    expect(styleOf('driver-marker-icon').iconSize).toBe(PLAIN_SIZE);
    expect(layer('driver-marker-glow')).toBeNull();
    expect(layersIn('driver-marker-src')).toEqual(['driver-marker-icon']);
    expect(layer('driver-pulse-circle')).not.toBeNull();
    expect(styleOf('driver-pulse-circle').circleOpacity).toBeCloseTo(0.15, 6);
  });

  it('no vehicle type: the almendrón, with the pulse ring and no glow', async () => {
    await renderRideMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: COPPELIA });
    await finishLoadingStyle();
    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-auto');
    expect(styleOf('driver-marker-icon').iconSize).toBe(PLAIN_SIZE);
    expect(layer('driver-marker-glow')).toBeNull();
    expect(layer('driver-pulse-circle')).not.toBeNull();
  });
});

// ------------------------------------------------------------
// SearchingDriverMarkers: the pilots reviewing the ride
// ------------------------------------------------------------

describe('SearchingDriverMarkers: Moto Deportiva pilots', () => {
  it('draws each pilot as the moto over the glow, not as an avatar', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto_deportiva',
      styleReady: true,
    });

    expect(annotations()).toEqual([]);
    const shape = shapeOf('searching-moto-deportiva');
    expect(shape.features?.map((f) => f.geometry.coordinates)).toEqual([lngLat(COPPELIA), lngLat(PLAZA)]);

    expect(styleOf('searching-moto-deportiva-glow').iconImage).toBe(GLOW_IMAGE);
    expect(belowOf('searching-moto-deportiva-glow')).toBe(MAP_STYLE_FIRST_LABEL_LAYER_ID);
    expect(styleOf('searching-moto-deportiva-icon').iconImage).toBe('marker-moto');
    expect(belowOf('searching-moto-deportiva-icon')).toBe('');
  });

  it('draws them at the size the accepted driver will have, so the marker does not jump', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto_deportiva',
      styleReady: true,
    });
    expect(styleOf('searching-moto-deportiva-icon').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
    expect(styleOf('searching-moto-deportiva-glow').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
  });

  it('once a pilot accepts, only that pilot stays on the map', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: 'p2',
      markerType: 'moto_deportiva',
      styleReady: true,
    });
    expect(shapeOf('searching-moto-deportiva').features?.map((f) => f.geometry.coordinates)).toEqual([lngLat(PLAZA)]);
  });

  it('waits for the style before drawing anything', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto_deportiva',
      styleReady: false,
    });
    expect(document.querySelector('[data-source]')).toBeNull();
    expect(document.querySelector('[data-layer]')).toBeNull();
    expect(annotations()).toEqual([]);
  });
});

describe('SearchingDriverMarkers: any other ride keeps the avatars', () => {
  it('one avatar per driver, no layers', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto',
      styleReady: true,
    });
    expect(annotations()).toEqual(['searching-driver-p1', 'searching-driver-p2']);
    expect(document.querySelector('[data-layer]')).toBeNull();
  });
});

describe('RideMapView passes the ride to the search markers', () => {
  it('a Moto Deportiva search shows the pilots as the moto over the glow, and only the one who accepts', async () => {
    await renderRideMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      vehicleType: 'moto_deportiva',
      searchingDrivers: PILOTS,
      acceptedDriverId: null,
    });
    expect(document.querySelector('[data-source="searching-moto-deportiva"]')).toBeNull();
    await finishLoadingStyle();
    expect(annotations()).toEqual([]);
    expect(shapeOf('searching-moto-deportiva').features).toHaveLength(2);
    expect(belowOf('searching-moto-deportiva-glow')).toBe(MAP_STYLE_FIRST_LABEL_LAYER_ID);

    await setMapProps({ acceptedDriverId: 'p1' });
    expect(shapeOf('searching-moto-deportiva').features?.map((f) => f.geometry.coordinates)).toEqual([lngLat(COPPELIA)]);
  });

  it('a plain moto search keeps the avatars', async () => {
    await renderRideMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      vehicleType: 'moto',
      searchingDrivers: PILOTS,
      acceptedDriverId: null,
    });
    await finishLoadingStyle();
    expect(annotations()).toEqual(['searching-driver-p1', 'searching-driver-p2']);
    expect(document.querySelector('[data-source="searching-moto-deportiva"]')).toBeNull();
  });
});
