// The size of a vehicle on the map is the size of its drawing, nose to tail (TG-8).
// Measured on the PNGs the web ships, whatever margin each one has.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VEHICLE_ARTWORK_LENGTH, VEHICLE_MARKER_LENGTH } from '@tricigo/utils';
import { DRAWING_PX, downloads, FILE_PX, stubVehicleImages } from '../../../screens/__tests__/support/vehicleImages';
import { artForLayer, inkBox, loadVehicleArt, paintArt, vehicleImageUrl, vehicleOf, vehicleTurns, type VehicleArt } from '../vehicleArt';

const VEHICLES = ['triciclo', 'moto', 'auto', 'confort', 'bicicleta', 'mensajeria'];
const px = (value: string) => Number(value.replace('px', ''));

describe.each(VEHICLES)('%s', (vehicle) => {
  const path = join(__dirname, '../../../../public', vehicleImageUrl(vehicle));

  it('its drawing is 44 px long on the ride, whatever the margins of its file', async () => {
    expect(existsSync(path), path).toBe(true);
    const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const ink = inkBox(data, info.width, info.height)!;
    // Seen from above with its nose up. A box (mensajeria) is about as wide as it is long.
    expect(ink.height).toBeGreaterThanOrEqual(ink.width);
    const el = document.createElement('span');
    paintArt(el, { url: vehicleImageUrl(vehicle), image: new Image(), file: info, ink }, VEHICLE_MARKER_LENGTH.trip);
    expect(px(el.style.height)).toBeCloseTo(44, 1);
    // The element is the drawing alone, so it turns around the middle of the vehicle.
    const scale = 44 / ink.height;
    const [x, y] = el.style.backgroundPosition.split(' ').map(px);
    const [width, height] = el.style.backgroundSize.split(' ').map(px);
    expect(-y!).toBeCloseTo(ink.y * scale, 1);
    expect(-x!).toBeCloseTo(ink.x * scale, 1);
    expect(width!).toBeCloseTo(info.width * scale, 1);
    expect(height!).toBeCloseTo(info.height * scale, 1);
  });
});

it('the vehicle of a marker type, and which of them have a front', () => {
  expect(vehicleOf('moto_deportiva')).toBe('moto');
  expect(vehicleOf('a vehicle from the future')).toBe('auto');
  expect(vehicleOf(null)).toBe('auto');
  expect(VEHICLES.filter((v) => !vehicleTurns(v))).toEqual(['mensajeria']);
});

it('an empty drawing has no box, and the soft edge of a shadow does not count', () => {
  expect(inkBox(new Uint8ClampedArray(4 * 4 * 4), 4, 4)).toBeNull();
  const image = new Uint8ClampedArray(4 * 4 * 4);
  image[3] = 10; // the corner, nearly transparent
  image[(1 * 4 + 2) * 4 + 3] = 255;
  image[(3 * 4 + 1) * 4 + 3] = 255;
  expect(inkBox(image, 4, 4)).toEqual({ x: 1, y: 1, width: 2, height: 3 });
});

describe('loading a drawing', () => {
  beforeEach(stubVehicleImages);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is downloaded and measured once, and again only after it failed', async () => {
    const first = loadVehicleArt('triciclo');
    expect(loadVehicleArt('triciclo')).toBe(first);
    expect(downloads.map((d) => d.url)).toEqual([vehicleImageUrl('triciclo')]);
    downloads[0]!.fail();
    await expect(first).rejects.toThrow(/did not load/);
    const second = loadVehicleArt('triciclo');
    expect(downloads).toHaveLength(2);
    downloads[1]!.done();
    const art = await second;
    expect(art.ink.height).toBe(DRAWING_PX);
    expect(loadVehicleArt('triciclo')).toBe(second);
  });

  it('for a layer of the map, the ratio makes it as long as it is asked', async () => {
    const loading = loadVehicleArt('moto');
    downloads[0]!.done();
    const { image, pixelRatio } = artForLayer(await loading, VEHICLE_MARKER_LENGTH.nearby)!;
    expect(image.height / pixelRatio).toBeCloseTo(28, 5);
  });

  it('without a canvas to read, the length mapBrand.ts knows is used', async () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const loading = loadVehicleArt('confort');
    downloads[0]!.done();
    const art: VehicleArt = await loading;
    // The web ships its files at @2x.
    const length = VEHICLE_ARTWORK_LENGTH.confort! * 2;
    expect(art.ink).toEqual({ x: 0, y: (FILE_PX - length) / 2, width: FILE_PX, height: length });
    expect(artForLayer(art, 28)).toBeNull();
  });
});
