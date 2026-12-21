import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';

// Both bundles use the same filename. A path-only check missed the driver
// still showing a modern sedan instead of the rider's side-view almendrón.
it.each([
  ['', 128],
  ['@2x', 256],
  ['@3x', 384],
] as const)('bundles the rider Auto artwork in the driver app for auto%s.png (%i px)', (suffix, size) => {
  const path = `assets/vehicles/selection/auto${suffix}.png`;
  const driver = readFileSync(resolve(__dirname, '../../..', path));
  const rider = readFileSync(resolve(__dirname, '../../../../client', path));

  expect(driver.equals(rider), path).toBe(true);
  // PNG IHDR width and height.
  expect([driver.readUInt32BE(16), driver.readUInt32BE(20)]).toEqual([size, size]);
});
