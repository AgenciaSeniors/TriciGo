#!/usr/bin/env node
// Generates the pins of the rider's map that Mapbox cannot draw as circles (TG-8):
//
//   dropoff-drop          the orange drop of the destination, its tip on the bottom edge
//   self-light, -dark     the rider's own dot, neutral, with its soft halo
//   self-*-bearing        the small wedge that says where the phone points
//
// The colours come from packages/utils/src/mapBrand.ts, and the drop from
// apps/client/src/lib/dropShape.ts. It fills its canvas, so the pin stands on its point
// (dropoff-pin.png, the old one, has 12 points of empty margin under the tip).
//
// Run: node scripts/generate-rider-map-pins.js

const path = require('path');
const sharp = require('sharp');
const jiti = require('jiti');

const ROOT = path.resolve(__dirname, '..');
const load = jiti(__filename, { interopDefault: true });
const { MAP_THEME } = load(path.join(ROOT, 'packages/utils/src/mapBrand.ts'));
const { dropSvg } = load(path.join(ROOT, 'apps/client/src/lib/dropShape.ts'));
const OUT = path.join(ROOT, 'apps/client/assets/markers');
const SCALES = [1, 2, 3];

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

const SELF_SIZE = 44;
const SELF = { halo: 20, haloOpacity: 0.16, dot: 7, ring: 2.5 };

function self({ fill, ring }) {
  const c = SELF_SIZE / 2;
  return svg(SELF_SIZE, SELF_SIZE, `
    <circle cx="${c}" cy="${c}" r="${SELF.halo}" fill="${fill}" fill-opacity="${SELF.haloOpacity}"/>
    <circle cx="${c}" cy="${c}" r="${SELF.dot + SELF.ring}" fill="${ring}"/>
    <circle cx="${c}" cy="${c}" r="${SELF.dot}" fill="${fill}"/>`);
}

function bearing({ fill }) {
  const c = SELF_SIZE / 2;
  const base = c - SELF.dot - SELF.ring - 1.5;
  return svg(SELF_SIZE, SELF_SIZE, `<path d="M${c} ${base - 6} L${c + 5} ${base} Q${c} ${base - 2.4} ${c - 5} ${base} Z" fill="${fill}"/>`);
}

const PINS = {
  'dropoff-drop': dropSvg(MAP_THEME.light.dropoff),
  'self-light': self(MAP_THEME.light.self),
  'self-light-bearing': bearing(MAP_THEME.light.self),
  'self-dark': self(MAP_THEME.dark.self),
  'self-dark-bearing': bearing(MAP_THEME.dark.self),
};

async function main() {
  for (const [name, source] of Object.entries(PINS)) {
    for (const scale of SCALES) {
      const file = path.join(OUT, `${name}${scale === 1 ? '' : `@${scale}x`}.png`);
      const { width, height } = await sharp(Buffer.from(source), { density: 72 * scale * 4 })
        .resize({ width: Number(/width="([\d.]+)"/.exec(source)[1]) * scale, kernel: 'lanczos3' })
        .png({ compressionLevel: 9 })
        .toFile(file);
      console.log(`✓ ${path.relative(ROOT, file)} (${width}x${height})`);
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
