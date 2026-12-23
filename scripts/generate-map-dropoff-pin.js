#!/usr/bin/env node
// Generates the destination pin the maps draw as an image of the style (TG-8).
//
// The artwork (assets/markers/dropoff-pin.png) is a white square of 1024 with the pin in the
// middle and the bolt as a hole. Drawn as it is, tinted, in a box of 44 points, the pin was
// 17 x 20 points, its tip was 12 points over the place and the street showed through the bolt.
// This one is 44 points tall, tip on the place, with the glyph filled and a rim that keeps it
// apart from the route, which is the same orange. Colours: MAP_THEME[*].dropoff in
// packages/utils/src/mapBrand.ts, the same in both themes.
//
// Run: node scripts/generate-map-dropoff-pin.js

const sharp = require('sharp');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const ARTWORK = path.join(ROOT, 'apps/driver/assets/markers/dropoff-pin.png');
const OUTPUT = path.join(ROOT, 'apps/driver/assets/markers/map-dropoff');

const FILL = '#FF4D00';
const GLYPH = '#FFFFFF';
/** Points. The pin is 44 tall; the tip is RIM + AIR points over the bottom edge. */
const SIZE = { width: 44, height: 50 };
const RIM = 2;
const AIR = 1;
const SUPERSAMPLE = 8;

async function main() {
  const { data: alpha, info } = await sharp(ARTWORK).ensureAlpha().extractChannel('alpha').raw()
    .toBuffer({ resolveWithObject: true });
  // The outline, row by row: what is inside it (the bolt too) is the pin.
  const rows = [];
  for (let y = 0; y < info.height; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < info.width; x += 1) {
      if (alpha[y * info.width + x] < 128) continue;
      if (left < 0) left = x;
      right = x;
    }
    if (left >= 0) rows.push({ y, left, right: right + 1 });
  }
  const top = rows[0].y;
  const bottom = rows[rows.length - 1].y + 1;
  const tipX = (rows[rows.length - 1].left + rows[rows.length - 1].right) / 2;
  const margin = RIM + AIR;
  const scale = (SIZE.height - 2 * margin) / (bottom - top);
  const point = (x, y) => `${((x - tipX) * scale + SIZE.width / 2).toFixed(3)},${((y - top) * scale + margin).toFixed(3)}`;
  const outline = [...rows.map((row) => point(row.left, row.y)), ...rows.reverse().map((row) => point(row.right, row.y))];

  for (const density of [1, 2, 3]) {
    const pixels = density * SUPERSAMPLE;
    const canvas = { width: SIZE.width * pixels, height: SIZE.height * pixels };
    const rim = Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${canvas.width}" height="${canvas.height}" viewBox="0 0 ${SIZE.width} ${SIZE.height}">` +
      `<polygon points="${outline.join(' ')}" fill="${GLYPH}" stroke="${GLYPH}" stroke-width="${2 * RIM}" stroke-linejoin="round"/></svg>`,
    );
    const drawn = Math.round(info.width * scale * pixels);
    const resized = await sharp(ARTWORK).ensureAlpha().extractChannel('alpha').resize(drawn, drawn).png().toBuffer();
    const shape = await sharp(resized)
      .extract({
        left: Math.round(tipX * scale * pixels - canvas.width / 2),
        top: Math.round((top * scale - margin) * pixels),
        ...canvas,
      })
      .extractChannel(0)
      .toBuffer();
    const pin = await sharp({ create: { ...canvas, channels: 3, background: FILL } }).joinChannel(shape).png().toBuffer();
    const large = await sharp(rim).composite([{ input: pin }]).png().toBuffer();
    const file = `${OUTPUT}${density === 1 ? '' : `@${density}x`}.png`;
    await sharp(large).resize(SIZE.width * density, SIZE.height * density).png({ compressionLevel: 9 }).toFile(file);
    console.log(path.relative(ROOT, file));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
