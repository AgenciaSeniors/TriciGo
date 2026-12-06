#!/usr/bin/env node
// Generates the soft orange glow drawn under the Moto Deportiva marker
// (TG-66, option A of the 2026-12-05 mockup): a radial gradient of the
// brand orange #FF4D00, no border, no circle.
//
// The glow is its own PNG, not baked into the moto, because the maps draw
// it as a separate layer BELOW the street labels and the route line, and
// the moto on top of everything. Both layers read the same point, so they
// move together.
//
// Geometry, taken from the mockup's CSS: a box 1.4 times the moto image,
// `radial-gradient(circle, rgba(255,77,0,0.42) 0%, rgba(255,77,0,0.16) 48%,
// rgba(255,77,0,0) 70%)`. A `circle` gradient with no size runs to the
// farthest corner of the box, so the ray is box / sqrt(2). Everything is
// measured against the moto marker's canvas, so the maps draw the glow with
// the SAME icon size as the moto and the proportion holds.
//
// Run: node scripts/generate-moto-deportiva-glow.js

const sharp = require('sharp');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const MOTO_MARKER = path.join(ROOT, 'apps/client/assets/vehicles/markers/moto.png');

const COLOR = { r: 0xff, g: 0x4d, b: 0x00 };
const BOX_TO_MOTO = 1.4;
const STOPS = [
  { at: 0, alpha: 0.42 },
  { at: 0.48, alpha: 0.16 },
  { at: 0.7, alpha: 0 },
];
const SUPERSAMPLE = 4;

const OUTPUTS = [
  { file: 'apps/client/assets/vehicles/markers/moto_deportiva_glow.png', scale: 1 },
  { file: 'apps/client/assets/vehicles/markers/moto_deportiva_glow@2x.png', scale: 2 },
  { file: 'apps/client/assets/vehicles/markers/moto_deportiva_glow@3x.png', scale: 3 },
  // The web only ships @2x markers (apps/web/public/images/vehicles/markers).
  { file: 'apps/web/public/images/vehicles/markers/moto_deportiva_glow@2x.png', scale: 2 },
];

function alphaAt(t) {
  if (t >= STOPS[STOPS.length - 1].at) return 0;
  for (let i = 1; i < STOPS.length; i += 1) {
    const a = STOPS[i - 1];
    const b = STOPS[i];
    if (t <= b.at) return a.alpha + ((t - a.at) / (b.at - a.at)) * (b.alpha - a.alpha);
  }
  return 0;
}

async function main() {
  const { width: motoSize, height } = await sharp(MOTO_MARKER).metadata();
  if (!motoSize || motoSize !== height) throw new Error(`moto.png should be square, got ${motoSize}x${height}`);

  const rayAt1x = (BOX_TO_MOTO * motoSize) / Math.SQRT2;
  const visibleRadiusAt1x = STOPS[STOPS.length - 1].at * rayAt1x;
  // Even logical size, so the centre falls between pixels at every density.
  const sizeAt1x = 2 * Math.ceil(visibleRadiusAt1x + 1);

  for (const { file, scale } of OUTPUTS) {
    const size = sizeAt1x * scale;
    const ray = rayAt1x * scale;
    const centre = size / 2;
    const pixels = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        let sum = 0;
        for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
          for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
            const dx = x + (sx + 0.5) / SUPERSAMPLE - centre;
            const dy = y + (sy + 0.5) / SUPERSAMPLE - centre;
            sum += alphaAt(Math.hypot(dx, dy) / ray);
          }
        }
        const i = (y * size + x) * 4;
        pixels[i] = COLOR.r;
        pixels[i + 1] = COLOR.g;
        pixels[i + 2] = COLOR.b;
        pixels[i + 3] = Math.round((sum / (SUPERSAMPLE * SUPERSAMPLE)) * 255);
      }
    }
    await sharp(pixels, { raw: { width: size, height: size, channels: 4 } })
      .png({ compressionLevel: 9 })
      .toFile(path.join(ROOT, file));
    console.log(`✓ ${file} (${size}x${size})`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
