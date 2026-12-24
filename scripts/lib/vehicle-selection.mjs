// The vehicle pictures a person chooses from, as files (TG-456): which drawing goes to which
// surface, and at what size. scripts/generate-vehicle-selection.mjs writes them and
// packages/utils/src/__tests__/vehicleSelectionArtwork.test.ts checks them.

import sharp from 'sharp';

/** One drawing per vehicle, in design/vehicle-selection/. */
export const SELECTION_VEHICLES = ['triciclo', 'moto', 'moto_deportiva', 'auto', 'confort', 'bicicleta', 'mensajeria'];

/** No driver chooses the Moto Deportiva: it is a service of the rider's app. */
const DRIVER_VEHICLES = SELECTION_VEHICLES.filter((vehicle) => vehicle !== 'moto_deportiva');

const DENSITIES = [['', 128], ['@2x', 256], ['@3x', 384]];

/** Every file: where it goes, the drawing it comes from and its side in pixels. */
export const SELECTION_FILES = [
  ...SELECTION_VEHICLES.flatMap((vehicle) =>
    DENSITIES.map(([suffix, size]) => ({ path: `apps/client/assets/vehicles/selection/${vehicle}${suffix}.png`, vehicle, size })),
  ),
  ...DRIVER_VEHICLES.flatMap((vehicle) =>
    DENSITIES.map(([suffix, size]) => ({ path: `apps/driver/assets/vehicles/selection/${vehicle}${suffix}.png`, vehicle, size })),
  ),
  ...SELECTION_VEHICLES.map((vehicle) => ({ path: `apps/web/public/images/vehicles/${vehicle}.png`, vehicle, size: 480 })),
];

/** The PNG of a drawing at a size. A palette keeps it at about a third of the weight. */
export function renderSelection(drawing, size) {
  return sharp(drawing)
    .resize(size, size, { fit: 'contain', kernel: 'lanczos3', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ palette: true, quality: 92, effort: 10, compressionLevel: 9 })
    .toBuffer();
}

/**
 * How far a file is from its drawing: the average difference per channel, 0 to 255, over a white
 * page. The palette moves it by about 1; the pictures these drawings replaced were 30 or more away.
 */
export async function distanceFromDrawing(file, drawing, size) {
  const pixels = (source) =>
    sharp(source)
      .resize(size, size, { fit: 'contain', kernel: 'lanczos3', background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .flatten({ background: '#FFFFFF' })
      .raw()
      .toBuffer();
  const [a, b] = await Promise.all([pixels(file), pixels(drawing)]);
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}
