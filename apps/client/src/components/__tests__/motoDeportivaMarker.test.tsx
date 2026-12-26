// ============================================================
// The Moto Deportiva marker on the rider's map (TG-66), drawn for real.
//
// mapMarkerImages.test.tsx checks the helpers and the image registry; this file renders the two
// components that draw the marker, RideMapView and SearchingDriverMarkers, so a change that loses
// the glow layer, its place under the street labels, the size or the filter of the accepted pilot
// turns a test red.
//
// @rnmapbox/maps (native) is the stand-in of src/screens/__tests__/mapStandIn. The sizes in points, with the
// map flat and tilted, are in rideMapVehicles.screen.test.tsx.
// ============================================================

import { act, createElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_STYLE_FIRST_LABEL_LAYER_ID, MAP_THEME, VEHICLE_ARTWORK_LENGTH, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import type { SearchingDriverPresence } from '@tricigo/types';
import {
  finishStyle, hasLayer, hasSource, height, mapStandIn, paintOf, resetMapStandIn, shapeOf, styleOf,
} from '@/screens/__tests__/mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('@/screens/__tests__/mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { RideMapView } from '@/components/RideMapView';
import { SearchingDriverMarkers } from '@/components/SearchingDriverMarkers';

const GLOW_IMAGE = 'marker-glow-moto_deportiva';
/** 44 points of moto (TG-8), and 10 % more for a Moto Deportiva (TG-66). */
const PLAIN_SIZE = VEHICLE_MARKER_LENGTH.trip / VEHICLE_ARTWORK_LENGTH.moto!;
const MOTO_DEPORTIVA_SIZE = PLAIN_SIZE * 1.1;

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };
const PLAZA = { latitude: 23.1225, longitude: -82.3859 };

function pilot(driverId: string, location: { latitude: number; longitude: number }): SearchingDriverPresence {
  return { driverId, name: `Piloto ${driverId}`, avatarUrl: null, vehicleType: 'moto', rating: 4.9, location, joinedAt: 0 };
}
const PILOTS = [pilot('p1', COPPELIA), pilot('p2', PLAZA)];

/** The faces of the drivers who are looking at the ride. */
const faces = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-marker^="searching-driver-"]')).map((n) => n.dataset.marker);
const layersIn = (sourceId: string) =>
  Array.from(document.querySelectorAll<HTMLElement>(`[data-source="${sourceId}"] [data-layer]`)).map((n) => n.dataset.layer);

const lngLat = (p: { latitude: number; longitude: number }) => [p.longitude, p.latitude];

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

beforeEach(resetMapStandIn);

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
    await finishStyle();

    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-moto');
    expect(styleOf('driver-marker-icon').iconImage).toEqual(['get', 'icon']);
    expect(styleOf('driver-marker-glow').iconImage).toBe(GLOW_IMAGE);
    expect([...mapStandIn.images]).toEqual(expect.arrayContaining(['marker-moto', GLOW_IMAGE]));

    // Under the lowest label layer of the style: under every street name. The moto is over them.
    expect(height('driver-marker-glow')).toBeGreaterThan(-1);
    expect(height('driver-marker-glow')).toBeLessThan(height(MAP_STYLE_FIRST_LABEL_LAYER_ID));
    expect(height('driver-marker-icon')).toBeGreaterThan(height(MAP_STYLE_FIRST_LABEL_LAYER_ID));
    // Same source, so the glow and the moto move together.
    expect(layersIn('driver-marker-src')).toEqual(['driver-marker-glow', 'driver-marker-icon']);
  });

  it('draws the moto 10 % larger than a plain driver, the glow at the same size', async () => {
    await renderRideMap(trip);
    await finishStyle();
    expect(styleOf('driver-marker-icon').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
    expect(styleOf('driver-marker-glow').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
  });

  it('has no pulse ring: the glow marks the spot', async () => {
    await renderRideMap(trip);
    await finishStyle();
    expect(hasLayer('driver-pulse-circle')).toBe(false);
    expect(hasLayer('driver-halo-circle')).toBe(false);
  });

  // It used to mount before: the moto then kept its place and lost its paint for the whole ride (TG-8).
  it('waits for the style, the moto and the glow, and both are painted', async () => {
    await renderRideMap(trip);
    expect(hasLayer('driver-marker-icon')).toBe(false);
    await finishStyle();
    expect(paintOf('driver-marker-glow')).not.toBeNull();
    expect(paintOf('driver-marker-icon')).not.toBeNull();
  });

  it('fades the glow with the moto', async () => {
    await renderRideMap({ ...trip, driverMarkerOpacity: 0.4 });
    await finishStyle();
    expect(styleOf('driver-marker-glow').iconOpacity).toBe(0.4);
  });
});

describe('RideMapView: the plain driver marker', () => {
  it('a moto: its own image, with the halo and no glow', async () => {
    await renderRideMap({
      pickupLocation: CAPITOLIO,
      dropoffLocation: HOTEL_NACIONAL,
      driverLocation: COPPELIA,
      rideStatus: 'driver_en_route',
      vehicleType: 'moto',
    });
    await finishStyle();

    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-moto');
    expect(styleOf('driver-marker-icon').iconSize).toBeCloseTo(PLAIN_SIZE, 6);
    expect(layersIn('driver-marker-src')).toEqual(['driver-pulse-circle', 'driver-halo-circle', 'driver-marker-icon']);
    expect(styleOf('driver-pulse-circle').circleOpacity).toBeCloseTo(MAP_THEME.light.halo.opacity, 6);
  });

  it('no vehicle type: the almendrón, with the halo and no glow', async () => {
    await renderRideMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, driverLocation: COPPELIA });
    await finishStyle();
    expect(shapeOf('driver-marker-src').properties?.icon).toBe('marker-auto');
    expect(styleOf('driver-marker-icon').iconSize).toBeCloseTo(VEHICLE_MARKER_LENGTH.trip / VEHICLE_ARTWORK_LENGTH.auto_clasico!, 6);
    expect(hasLayer('driver-marker-glow')).toBe(false);
    expect(hasLayer('driver-pulse-circle')).toBe(true);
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
    });

    expect(faces()).toEqual([]);
    const shape = shapeOf('searching-moto-deportiva');
    expect(shape.features?.map((f) => f.geometry.coordinates)).toEqual([lngLat(COPPELIA), lngLat(PLAZA)]);

    expect(styleOf('searching-moto-deportiva-glow').iconImage).toBe(GLOW_IMAGE);
    expect(styleOf('searching-moto-deportiva-icon').iconImage).toBe('marker-moto');
  });

  it('draws them at the size the accepted driver will have, so the marker does not jump', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto_deportiva',
    });
    expect(styleOf('searching-moto-deportiva-icon').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
    expect(styleOf('searching-moto-deportiva-glow').iconSize).toBeCloseTo(MOTO_DEPORTIVA_SIZE, 6);
  });

  it('once a pilot accepts, only that pilot stays on the map', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: 'p2',
      markerType: 'moto_deportiva',
    });
    expect(shapeOf('searching-moto-deportiva').features?.map((f) => f.geometry.coordinates)).toEqual([lngLat(PLAZA)]);
  });
});

describe('SearchingDriverMarkers: any other ride keeps the avatars', () => {
  it('one avatar per driver, no layers', async () => {
    await renderScreen(SearchingDriverMarkers, {
      drivers: PILOTS,
      acceptedDriverId: null,
      markerType: 'moto',
    });
    expect(faces()).toEqual(['searching-driver-p1', 'searching-driver-p2']);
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
    expect(hasSource('searching-moto-deportiva')).toBe(false);
    await finishStyle();
    expect(faces()).toEqual([]);
    expect(shapeOf('searching-moto-deportiva').features).toHaveLength(2);
    expect(height('searching-moto-deportiva-glow')).toBeGreaterThan(-1);
    expect(height('searching-moto-deportiva-glow')).toBeLessThan(height(MAP_STYLE_FIRST_LABEL_LAYER_ID));
    expect(height('searching-moto-deportiva-icon')).toBeGreaterThan(height(MAP_STYLE_FIRST_LABEL_LAYER_ID));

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
    await finishStyle();
    expect(faces()).toEqual(['searching-driver-p1', 'searching-driver-p2']);
    expect(hasSource('searching-moto-deportiva')).toBe(false);
  });
});
