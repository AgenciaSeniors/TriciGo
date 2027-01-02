// ============================================================
// The drawing of a vehicle on the maps, as pixels (TG-8).
//
// Shared by scripts/generate-vehicle-markers.mjs, which writes the PNGs, and
// by packages/utils/src/__tests__/vehicleMarkerArtwork.test.ts, which checks
// that the PNGs in the repository are what the drawings give.
// ============================================================

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';

/** Every vehicle is this long at @1x: what VEHICLE_ARTWORK_LENGTH says. */
export const LENGTH = 48;
/** White rim given to a drawing that was not made to measure, in the same units. */
const RIM = 1.75;
/** Pixels per unit while a drawing is being fitted: four times @3x. */
const FINE = 12;
/** A PNG drawn smaller than this would come out soft at @3x. */
const MIN_PNG_HEIGHT = 300;

/**
 * The file a vehicle is drawn in: its SVG, or a big PNG with a transparent
 * background. Changing the drawing is changing that file, never the code.
 */
export function findDrawing(folder, vehicle) {
  const found = ['svg', 'png'].map((extension) => join(folder, `${vehicle}.${extension}`)).filter((file) => existsSync(file));
  if (found.length === 0) throw new Error(`${vehicle}: no ${vehicle}.svg or ${vehicle}.png in ${folder}`);
  if (found.length > 1) throw new Error(`${vehicle}: there is an SVG and a PNG in ${folder}, and only one can be its drawing`);
  return found[0];
}

/** The marker of a drawing at a density: exactly LENGTH × density tall, with no empty margin. */
export async function renderMarker(file, density) {
  const source = readFileSync(file);
  const { format, height } = await sharp(source).metadata();
  // An SVG 48 tall is drawn to measure, rim included: each size comes straight
  // from the vector (72 dpi is one pixel per unit).
  if (format === 'svg' && height === LENGTH) return pixels(sharp(source, { density: 72 * density }));
  const fitted = await fit(source, format, height, file);
  return pixels(
    sharp(fitted.data, { raw: { width: fitted.width, height: fitted.height, channels: 4 } })
      .resize({ width: Math.round(fitted.width / FINE) * density, height: LENGTH * density, fit: 'fill' }),
  );
}

async function pixels(image) {
  const { data, info } = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

/** Names of the sides whose outermost pixels are all empty. */
export function emptySides({ data, width, height }) {
  const alpha = (x, y) => data[(y * width + x) * 4 + 3];
  const row = (y) => Array.from({ length: width }, (_, x) => alpha(x, y)).every((a) => a === 0);
  const column = (x) => Array.from({ length: height }, (_, y) => alpha(x, y)).every((a) => a === 0);
  return Object.entries({ top: row(0), bottom: row(height - 1), left: column(0), right: column(width - 1) })
    .filter(([, empty]) => empty)
    .map(([side]) => side);
}

// ── A drawing made by somebody else ──────────────────────────

/** Takes the margin off a drawing, makes it as long as the rest and gives it the white rim. */
async function fit(source, format, height, file) {
  const big = format === 'svg' ? sharp(source, { density: Math.min(2400, 72 * Math.max(1, 1200 / height)) }) : sharp(source);
  const image = await pixels(big);
  const box = drawnBox(image);
  if (!box) throw new Error(`${file}: it is empty`);
  if (box.width === image.width && box.height === image.height && image.data[3] > 127) {
    throw new Error(`${file}: it has no transparent background`);
  }
  if (box.height < MIN_PNG_HEIGHT) throw new Error(`${file}: the vehicle is ${box.height} px long and needs ${MIN_PNG_HEIGHT} to be sharp at @3x`);

  const rim = Math.round(RIM * FINE);
  const inner = LENGTH * FINE - 2 * rim;
  const drawing = await pixels(
    sharp(image.data, { raw: { width: image.width, height: image.height, channels: 4 } })
      .extract(box)
      .resize({ height: inner }),
  );
  return withRim(drawing, rim);
}

/** Where the drawing is inside its image. */
function drawnBox({ data, width, height }) {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] < 128) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  return right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 };
}

/** The drawing on top of its own shape, `radius` pixels wider and white. */
function withRim(drawing, radius) {
  const width = drawing.width + 2 * radius;
  const height = drawing.height + 2 * radius;
  const solid = (x, y) => x >= 0 && y >= 0 && x < drawing.width && y < drawing.height && drawing.data[(y * drawing.width + x) * 4 + 3] > 127;
  // Every pixel of the edge paints a disc. The last pixel of the disc is half covered, so it stays smooth.
  const rim = new Float32Array(width * height);
  for (let y = 0; y < drawing.height; y += 1) {
    for (let x = 0; x < drawing.width; x += 1) {
      if (!solid(x, y) || (solid(x - 1, y) && solid(x + 1, y) && solid(x, y - 1) && solid(x, y + 1))) continue;
      for (let dy = -radius; dy <= radius; dy += 1) {
        for (let dx = -radius; dx <= radius; dx += 1) {
          const covered = Math.min(1, radius + 0.5 - Math.hypot(dx, dy));
          const i = (y + radius + dy) * width + x + radius + dx;
          if (covered > rim[i]) rim[i] = covered;
        }
      }
    }
  }
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const [sx, sy] = [x - radius, y - radius];
      const inside = sx >= 0 && sy >= 0 && sx < drawing.width && sy < drawing.height;
      const s = (sy * drawing.width + sx) * 4;
      const over = inside ? drawing.data[s + 3] / 255 : 0;
      const under = (solid(sx, sy) ? 1 : rim[i]) * (1 - over);
      const alpha = over + under;
      if (alpha === 0) continue;
      for (let c = 0; c < 3; c += 1) data[i * 4 + c] = Math.round(((inside ? drawing.data[s + c] : 0) * over + 255 * under) / alpha);
      data[i * 4 + 3] = Math.round(alpha * 255);
    }
  }
  return { data, width, height };
}
