// ============================================================
// The vehicle pictures a person chooses from, as files (TG-456): the rider, the driver and the
// web show the same drawing of each vehicle, at every density.
//
// Until now the same file name was another picture in each app: the rider saw an almendrón for
// "Auto" and the driver a modern sedan. A test of the screens cannot see that, because it only
// reads the name of the file.
// ============================================================

import { existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { SELECTION_FILES, SELECTION_VEHICLES, distanceFromDrawing } from '../../../../scripts/lib/vehicle-selection.mjs';

const ROOT = new URL('../../../../', import.meta.url);
const file = (path: string) => fileURLToPath(new URL(path, ROOT));
const pngs = (folder: string) => readdirSync(file(folder)).filter((name) => name.endsWith('.png')).sort();

describe('vehicle pictures to choose from', () => {
  it.each(SELECTION_FILES)('$path is the drawing of $vehicle at $size px', async ({ path, vehicle, size }) => {
    const drawing = file(`design/vehicle-selection/${vehicle}.png`);
    const { width, height, hasAlpha } = await sharp(file(path)).metadata();
    expect({ width, height, hasAlpha }).toEqual({ width: size, height: size, hasAlpha: true });
    // Up to 2 is the palette; the pictures these drawings replaced were 30 or more away.
    expect(await distanceFromDrawing(file(path), drawing, size)).toBeLessThan(5);
  });

  it('has a drawing for every vehicle, and no picture without one', () => {
    expect(pngs('design/vehicle-selection')).toEqual(SELECTION_VEHICLES.map((vehicle) => `${vehicle}.png`).sort());
    for (const folder of ['apps/client/assets/vehicles/selection', 'apps/driver/assets/vehicles/selection']) {
      const listed = SELECTION_FILES.filter(({ path }) => path.startsWith(`${folder}/`)).map(({ path }) => path.slice(folder.length + 1));
      expect(pngs(folder)).toEqual(listed.sort());
    }
  });

  it('keeps the drawings big enough for the largest size', async () => {
    const largest = Math.max(...SELECTION_FILES.map(({ size }) => size));
    for (const vehicle of SELECTION_VEHICLES) {
      const path = file(`design/vehicle-selection/${vehicle}.png`);
      expect(existsSync(path)).toBe(true);
      expect((await sharp(path).metadata()).width).toBeGreaterThanOrEqual(largest);
    }
  });
});
