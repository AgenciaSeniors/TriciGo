#!/usr/bin/env node
// Exports the vehicle pictures a person chooses from (TG-456) to the two apps and the web,
// from the drawings in design/vehicle-selection/:
//
//   node scripts/generate-vehicle-selection.mjs
//
// To change a drawing, replace its PNG in that folder and run this. The markers of the maps,
// seen from above, are another family: scripts/generate-vehicle-markers.mjs.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SELECTION_FILES, renderSelection } from './lib/vehicle-selection.mjs';

const ROOT = new URL('../', import.meta.url);
const file = (path) => fileURLToPath(new URL(path, ROOT));

for (const { path, vehicle, size } of SELECTION_FILES) {
  const png = await renderSelection(file(`design/vehicle-selection/${vehicle}.png`), size);
  writeFileSync(file(path), png);
  console.log(`${path}  ${size} px  ${Math.round(png.length / 1024)} KB`);
}
