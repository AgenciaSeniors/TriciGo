// ============================================================
// How big the vehicles are on the rider's map, and where they look (TG-8).
//
// Measured on 2026-12-23: the moto of a ride was drawn 13 × 20 points, because its
// size was a multiplier of a PNG with a wide empty margin and because the map was
// tilted and the vehicle lay flat on it. The size here is the one of the drawing on
// the phone, in points, with the map flat and tilted.
// ============================================================

import { act, createElement, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { VEHICLE_ARTWORK_LENGTH, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import type { SearchingDriverPresence } from '@tricigo/types';
import { finishStyle, mapStandIn, resetMapStandIn, shapeOf, styleOf, type Paint } from './mapStandIn';

vi.mock('@/lib/mapbox', async (original) =>
  (await import('./mapStandIn')).mapboxModule(await original<Record<string, unknown>>()));

import { MAP_MARKER_IMAGES } from '@/components/mapMarkerImages';
import { RideMapView } from '@/components/RideMapView';

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL = { latitude: 23.1428, longitude: -82.3829 };
const COPPELIA = { latitude: 23.139, longitude: -82.3826 };

/** Points of drawing in the PNG behind each image of the map. `marker-auto` is the almendrón. */
const ARTWORK: Record<string, number> = {
  'marker-triciclo': VEHICLE_ARTWORK_LENGTH.triciclo!,
  'marker-moto': VEHICLE_ARTWORK_LENGTH.moto!,
  'marker-auto': VEHICLE_ARTWORK_LENGTH.auto_clasico!,
  'marker-confort': VEHICLE_ARTWORK_LENGTH.confort!,
  'marker-mensajeria': VEHICLE_ARTWORK_LENGTH.mensajeria!,
  'marker-bicicleta': VEHICLE_ARTWORK_LENGTH.bicicleta!,
};

type Properties = Record<string, unknown>;
const read = (value: unknown, properties: Properties): unknown =>
  Array.isArray(value) && value[0] === 'get' ? properties[value[1] as string] : value;

/** Nose to tail on the screen, with the map tilted `pitch` degrees and the vehicle driving away from the rider. */
function pointsLong(style: Paint, properties: Properties, pitch: number): number {
  const image = read(style.iconImage, properties) as string;
  const drawing = ARTWORK[image];
  if (!drawing) throw new Error(`no vehicle called ${image}`);
  const length = (read(style.iconSize, properties) as number) * drawing;
  // Lying on the map the vehicle is foreshortened like the street under it.
  return style.iconPitchAlignment === 'map' ? length * Math.cos((pitch * Math.PI) / 180) : length;
}

let setProps: (props: Record<string, unknown>) => Promise<void>;

async function renderMap(initial: Record<string, unknown>) {
  let set: (p: Record<string, unknown>) => void = () => undefined;
  function Probe() {
    const [props, setState] = useState(initial);
    set = setState;
    return createElement(RideMapView, props as never);
  }
  await renderScreen(Probe);
  setProps = (props) => act(async () => set({ ...initial, ...props }));
  await finishStyle();
}

/** Enough for any glide between two positions to end. */
const settle = (ms = 6000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  resetMapStandIn();
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
  });
});
afterEach(() => {
  vi.useRealTimers();
});

const trip = {
  pickupLocation: CAPITOLIO,
  dropoffLocation: HOTEL_NACIONAL,
  driverLocation: COPPELIA,
  driverHeading: 90,
  rideStatus: 'driver_en_route',
};

describe.each([0, 45, 60])('with the map tilted %i degrees', (pitch) => {
  it.each(['triciclo', 'moto', 'auto', 'confort', 'mensajeria', 'bicicleta', undefined])('the vehicle of the ride is 44 points long: %s', async (vehicleType) => {
    await renderMap({ ...trip, vehicleType });
    expect(pointsLong(styleOf('driver-marker-icon'), shapeOf('driver-marker-src').properties!, pitch))
      .toBeCloseTo(VEHICLE_MARKER_LENGTH.trip, 1);
  });

  it('the Moto Deportiva is 10 % longer, and its glow grows with it', async () => {
    await renderMap({ ...trip, vehicleType: 'moto_deportiva' });
    const moto = styleOf('driver-marker-icon');
    expect(pointsLong(moto, shapeOf('driver-marker-src').properties!, pitch)).toBeCloseTo(VEHICLE_MARKER_LENGTH.trip * 1.1, 1);
    const glow = styleOf('driver-marker-glow');
    // The glow is drawn around the moto's own box (scripts/generate-moto-deportiva-glow.js).
    expect(glow.iconSize).toBeCloseTo(moto.iconSize as number, 6);
    expect(glow.iconPitchAlignment).toBe(moto.iconPitchAlignment);
  });

  it('the vehicles nearby are 28 points long, whatever they are', async () => {
    const types = ['triciclo', 'moto', 'auto', 'confort', 'mensajeria', 'bicicleta'];
    await renderMap({
      pickupLocation: CAPITOLIO,
      nearbyVehicles: types.map((vehicle_type, i) => ({
        driver_profile_id: `d${i}`, latitude: 23.135 + i * 0.001, longitude: -82.36, vehicle_type, heading: 90,
      })),
    });
    await settle();
    const { features } = shapeOf('nearby-vehicles');
    expect(features).toHaveLength(types.length);
    for (const feature of features!) {
      expect({ icon: feature.properties.icon, long: Math.round(pointsLong(styleOf('nearby-icons'), feature.properties, pitch) * 10) / 10 })
        .toEqual({ icon: feature.properties.icon, long: VEHICLE_MARKER_LENGTH.nearby });
    }
  });
});

it('vehicles around that have no room do not pile up, and the ride\'s own is always drawn', async () => {
  await renderMap({ nearbyVehicles: [{ driver_profile_id: 'a', ...CAPITOLIO, vehicle_type: 'moto', heading: 0 }], driverLocation: CAPITOLIO, vehicleType: 'moto' });
  await settle();
  expect(styleOf('nearby-icons')).toMatchObject({ iconAllowOverlap: false });
  expect(styleOf('driver-marker-icon')).toMatchObject({ iconAllowOverlap: true });
});

it('a vehicle around that is kilometres from where it was appears there: it does not fly across the city in a second', async () => {
  const taxi = (latitude: number) => ({
    pickupLocation: CAPITOLIO, nearbyVehicles: [{ driver_profile_id: 'a', latitude, longitude: -82.36, vehicle_type: 'moto', heading: 90 }],
  });
  const seen = async (ms: number) => {
    const latitudes: number[] = [];
    for (let passed = 0; passed < ms; passed += 100) {
      await settle(100);
      latitudes.push((shapeOf('nearby-vehicles').features![0]!.geometry as { coordinates: number[] }).coordinates[1]!);
    }
    return latitudes;
  };
  await renderMap(taxi(23.13));
  await settle();
  // The app was in the background, and the list is another one.
  await setProps(taxi(23.16));
  for (const latitude of await seen(1500)) expect([23.13, 23.16]).toContain(latitude);
  // A street further is still a movement.
  await setProps(taxi(23.163));
  expect((await seen(1500)).filter((latitude) => latitude > 23.1601 && latitude < 23.1629).length).toBeGreaterThan(3);
});

describe('the drawing behind each vehicle', () => {
  it('is the PNG its length was measured on', () => {
    const files = Object.fromEntries(Object.keys(ARTWORK).map((image) => {
      const asset = MAP_MARKER_IMAGES[image as keyof typeof MAP_MARKER_IMAGES] as unknown as { uri: string };
      return [image, asset.uri.split('/').pop()!.replace(/(@\dx)?\.png.*$/, '')];
    }));
    expect(files).toEqual({
      'marker-triciclo': 'triciclo', 'marker-moto': 'moto', 'marker-auto': 'auto_clasico',
      'marker-confort': 'confort', 'marker-mensajeria': 'mensajeria', 'marker-bicicleta': 'bicicleta',
    });
  });

  it('a type this version does not know is drawn as a car, not left out', async () => {
    await renderMap({
      pickupLocation: CAPITOLIO,
      nearbyVehicles: [{ driver_profile_id: 'd', latitude: 23.135, longitude: -82.36, vehicle_type: 'helicoptero', heading: 0 }],
    });
    await settle();
    const [vehicle] = shapeOf('nearby-vehicles').features!;
    expect(mapStandIn.images.has(vehicle!.properties.icon as string)).toBe(true);
    expect(pointsLong(styleOf('nearby-icons'), vehicle!.properties, 0)).toBeCloseTo(VEHICLE_MARKER_LENGTH.nearby, 1);
  });
});

describe('where the vehicle looks', () => {
  const heading = () => shapeOf('driver-marker-src').properties!.heading as number;
  const east = (metres: number) => ({ latitude: COPPELIA.latitude, longitude: COPPELIA.longitude + metres / 102_400 });

  it('keeps looking where it was going when the driver stops', async () => {
    await renderMap({ ...trip, driverLocation: east(0), driverHeading: 88, vehicleType: 'auto' });
    await setProps({ driverLocation: east(40), driverHeading: 88 });
    await settle();
    expect(Math.abs(heading() - 88)).toBeLessThan(6);
    // Stopped at a light: Android says 0, iOS says -1, and the server answers 0 when it does not know.
    for (const unknown of [0, 0, null, -1]) {
      await setProps({ driverLocation: { ...east(41) }, driverHeading: unknown });
      await settle();
    }
    expect(Math.abs(heading() - 88)).toBeLessThan(6);
  });

  it('looks where it goes when the phone gives no heading', async () => {
    await renderMap({ ...trip, driverLocation: east(0), driverHeading: 0, vehicleType: 'auto' });
    await setProps({ driverLocation: east(60), driverHeading: 0 });
    await settle();
    await setProps({ driverLocation: east(120), driverHeading: 0 });
    await settle();
    expect(Math.abs(heading() - 90)).toBeLessThan(20);
  });

  it('turns with the map, so it stays on its street when the rider turns the map', async () => {
    await renderMap({ ...trip, vehicleType: 'auto' });
    expect(styleOf('driver-marker-icon').iconRotationAlignment).toBe('map');
  });

  it('a box of deliveries has no front: it is never turned', async () => {
    await renderMap({ ...trip, vehicleType: 'mensajeria' });
    expect(heading()).toBe(0);
  });
});

describe('the pilots of a Moto Deportiva, while they look at the ride', () => {
  const pilot: SearchingDriverPresence = {
    driverId: 'p1', name: 'Piloto', avatarUrl: null, vehicleType: 'moto', rating: 4.9, location: COPPELIA, joinedAt: 0,
  };

  it('are drawn at the size the one who accepts will have', async () => {
    await renderMap({ pickupLocation: CAPITOLIO, dropoffLocation: HOTEL_NACIONAL, vehicleType: 'moto_deportiva', searchingDrivers: [pilot] });
    const moto = styleOf('searching-moto-deportiva-icon');
    for (const pitch of [0, 45]) {
      expect(pointsLong(moto, {}, pitch)).toBeCloseTo(VEHICLE_MARKER_LENGTH.trip * 1.1, 1);
    }
    expect(styleOf('searching-moto-deportiva-glow').iconSize).toBeCloseTo(moto.iconSize as number, 6);
  });
});
