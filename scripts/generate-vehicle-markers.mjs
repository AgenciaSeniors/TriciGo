#!/usr/bin/env node
// ============================================================
// Exports the vehicle markers of every map from their drawings (TG-8).
//
//   node scripts/generate-vehicle-markers.mjs
//     Every PNG the two apps, the web and the panel load, from the drawings in
//     design/vehicle-markers/, and the Moto Deportiva's glow.
//
//   node scripts/generate-vehicle-markers.mjs --sheet <folder>
//     Another version of the six drawings, only into the comparison sheet
//     (docs/qa/tg8-vehicles/index.html), which then shows it beside the rest.
//
// A drawing is <vehicle>.svg or <vehicle>.png. To ship another version, put its
// files in design/vehicle-markers/ and run the first command: no code changes.
// The rules of a drawing are in the README of that folder.
//
// A PNG has no empty margin, its height is the vehicle's length and its middle
// is the middle of the vehicle, so `vehicleIconSize()` gives the size on screen
// and the map turns the marker around its centre. Each size is drawn from the
// source, never from a smaller PNG: that is what keeps @1x sharp.
// ============================================================

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { emptySides, findDrawing, renderMarker } from './lib/vehicle-markers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAP_BRAND = 'packages/utils/src/mapBrand.ts';

/** PNG name → drawing. The apps load the almendrón as `auto_clasico` (BUG-218);
 *  the web and the panel, as `auto`. `auto` in the apps is the same drawing, so
 *  no file is left with the modern sedan it used to be. */
const VEHICLES = {
  triciclo: 'triciclo',
  moto: 'moto',
  auto: 'auto',
  confort: 'confort',
  mensajeria: 'mensajeria',
  bicicleta: 'bicicleta',
};
const APP_VEHICLES = { ...VEHICLES, auto_clasico: 'auto' };
const { mensajeria: _parcel, ...PANEL_VEHICLES } = VEHICLES;

const ALL_DENSITIES = { '': 1, '@2x': 2, '@3x': 3 };
const SURFACES = [
  { dir: 'apps/client/assets/vehicles/markers', vehicles: APP_VEHICLES, densities: ALL_DENSITIES },
  { dir: 'apps/driver/assets/vehicles/markers', vehicles: APP_VEHICLES, densities: ALL_DENSITIES },
  { dir: 'apps/web/public/images/vehicles/markers', vehicles: VEHICLES, densities: ALL_DENSITIES },
  // The panel draws a vehicle at 30 px or less from one file with no suffix: the 2x one.
  { dir: 'apps/admin/public/vehicles', vehicles: PANEL_VEHICLES, densities: { '': 2 } },
];
const SHEET = [{ dir: 'docs/qa/tg8-vehicles/other', vehicles: VEHICLES, densities: { '@2x': 2, '@3x': 3 } }];

/** What VEHICLE_ARTWORK_LENGTH says, read from the source so this runs without a build. */
function declaredLengths() {
  const source = readFileSync(join(ROOT, MAP_BRAND), 'utf8');
  const body = /VEHICLE_ARTWORK_LENGTH: Record<string, number> = \{([^}]*)\}/.exec(source)?.[1];
  if (!body) throw new Error(`VEHICLE_ARTWORK_LENGTH not found in ${MAP_BRAND}`);
  return Object.fromEntries([...body.matchAll(/(\w+): ([\d.]+)/g)].map(([, name, length]) => [name, Number(length)]));
}

const { sheet } = parseArgs({ options: { sheet: { type: 'string' } } }).values;
const drawings = sheet ? resolve(sheet) : join(ROOT, 'design/vehicle-markers');
const declared = declaredLengths();
const problems = [];

for (const { dir, vehicles, densities } of sheet ? SHEET : SURFACES) {
  mkdirSync(join(ROOT, dir), { recursive: true });
  for (const [name, drawing] of Object.entries(vehicles)) {
    const source = findDrawing(drawings, drawing);
    for (const [suffix, density] of Object.entries(densities)) {
      const image = await renderMarker(source, density);
      const file = `${dir}/${name}${suffix}.png`;
      const empty = emptySides(image);
      if (empty.length) problems.push(`${file}: empty margin (${empty.join(', ')})`);
      if (declared[name] !== image.height / density) {
        problems.push(`${MAP_BRAND}: VEHICLE_ARTWORK_LENGTH.${name} is ${declared[name]} and ${file} is ${image.height / density} long`);
      }
      await sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toFile(join(ROOT, file));
      console.log(`✓ ${file} (${image.width}x${image.height})`);
    }
  }
}

// The glow is measured against the moto.
if (!sheet) execFileSync(process.execPath, [join(ROOT, 'scripts/generate-moto-deportiva-glow.js')], { stdio: 'inherit' });

if (problems.length) {
  console.error(`\n${problems.join('\n')}`);
  process.exit(1);
}
