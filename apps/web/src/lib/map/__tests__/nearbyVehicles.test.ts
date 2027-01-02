// The vehicles near the pickup: the drawing of each one, 28 px long, turned the
// way it goes and upright on the screen (TG-8).

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { finishStyle, resetMapbox, theMap, FakeMap } from '../../../screens/__tests__/support/fakeMapbox';
import { downloads, stubVehicleImages } from '../../../screens/__tests__/support/vehicleImages';
import { NEARBY_LAYER, NEARBY_SOURCE, NEARBY_VEHICLES_LAYER, nearbyFeatures, showNearbyVehicles } from '../nearbyVehicles';

const at = (latitude: number, longitude: number) => ({ latitude, longitude });
const VEHICLES = [
  { ...at(23.13, -82.38), heading: 90, vehicle_type: 'triciclo' },
  { ...at(23.131, -82.381), heading: null, vehicle_type: 'moto' },
];
const shown = () => (theMap().sources[NEARBY_SOURCE]?.data.features ?? []) as GeoJSON.Feature<GeoJSON.Point>[];
const setData = (id: string, data: GeoJSON.FeatureCollection) => theMap().getSource(id)!.setData(data as never);
const show = (vehicles: typeof VEHICLES, ready = () => true) => showNearbyVehicles(theMap() as never, vehicles, ready, setData);
/** Every drawing that was asked for comes, but the ones of `lost`. A page downloads each one once. */
const drawings = (lost?: string) => {
  for (const { url, done, fail } of downloads.splice(0)) (lost && url.includes(lost) ? fail : done)();
};

beforeEach(async () => {
  resetMapbox();
  stubVehicleImages();
  new FakeMap({ container: document.createElement('div'), style: '', center: [-82.38, 23.13], zoom: 15 });
  await finishStyle();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('each one with its drawing and its heading; a box is not turned and a place that is not one is skipped', () => {
  const { features } = nearbyFeatures([
    ...VEHICLES,
    { ...at(23.13, -82.38), heading: 45, vehicle_type: 'mensajeria' },
    { ...at(0, 0), heading: 45, vehicle_type: 'moto' },
    { ...at(23.13, -82.38), heading: 45, vehicle_type: 'something new' },
  ]);
  expect(features.map((f) => f.properties)).toEqual([
    { image: 'nearby-triciclo', heading: 90 },
    { image: 'nearby-moto', heading: 0 },
    { image: 'nearby-mensajeria', heading: 0 },
    { image: 'nearby-auto', heading: 45 },
  ]);
});

it('they turn with the map and stand upright when it is tilted', () => {
  expect(NEARBY_VEHICLES_LAYER.layout).toMatchObject({ 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'viewport' });
});

it('appear when their drawings are there, 28 px long', async () => {
  const showing = show(VEHICLES);
  expect(shown()).toEqual([]);
  drawings();
  await showing;
  expect(shown()).toHaveLength(2);
  expect(theMap().layers.at(-1)!.id).toBe(NEARBY_LAYER);
  const { image, pixelRatio } = theMap().images.get('nearby-triciclo')!;
  expect((image as ImageData).height / pixelRatio).toBeCloseTo(28, 5);
  // The next answer only moves them, and an empty one takes them off.
  await show([{ ...VEHICLES[0]!, ...at(23.14, -82.38) }]);
  expect(shown().map((f) => f.geometry.coordinates)).toEqual([[-82.38, 23.14]]);
  await show([]);
  expect(shown()).toEqual([]);
});

it('one whose drawing did not come waits, and the rest are there', async () => {
  const showing = show([VEHICLES[0]!, { ...VEHICLES[1]!, vehicle_type: 'bicicleta' }]);
  drawings('bicicleta');
  await showing;
  expect(shown().map((f) => f.properties!.image)).toEqual(['nearby-triciclo']);
});

it('nothing is added to a map that is changing its style, or that is gone', async () => {
  const showing = show(VEHICLES, () => false);
  drawings();
  await showing;
  expect(theMap().getSource(NEARBY_SOURCE)).toBeUndefined();
});
