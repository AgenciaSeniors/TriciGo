// ============================================================
// The photo behind the logo in the login of the two apps (TG-483).
//
// The logo and the line below it are written on the sky, so the sky has to be
// dark enough for white, and it ends on top in the flat colour the header uses
// above the photo when the letters are very large. A new photo without either
// would look fine on one phone and unreadable on another, and nothing fails.
// ============================================================

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

const file = (path: string) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url));
const header = readFileSync(file('packages/ui/src/LoginHeader.tsx'), 'utf8');
const SKY = /LOGIN_SKY = \{ client: '(#\w{6})', driver: '(#\w{6})' \}/.exec(header)!;
const [, width, height] = /LOGIN_PHOTO_RATIO = (\d+) \/ (\d+)/.exec(header)!.map(Number);
const ROOM = Number(/LOGIN_PHOTO_ROOM = ([\d.]+)/.exec(header)![1]);

const linear = (v: number) => (v <= 0.04045 * 255 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (r: number, g: number, b: number) => 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);

describe.each([
  ['client', SKY[1]!],
  ['driver', SKY[2]!],
])('the login photo of the %s app', (app, sky) => {
  const photo = () => sharp(file(`apps/${app}/assets/login-hero.jpg`)).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  it('has the proportions the header gives it', async () => {
    const { info } = await photo();
    expect([info.width, info.height]).toEqual([width, height]);
  });

  it('ends on top in the flat colour of the header', async () => {
    const { data, info } = await photo();
    const want = [1, 3, 5].map((at) => parseInt(sky.slice(at, at + 2), 16));
    let furthest = 0;
    for (let i = 0; i < info.width * 4 * 3; i++) furthest = Math.max(furthest, Math.abs(data[i]! - want[i % 3]!));
    expect(furthest).toBeLessThanOrEqual(4);
  });

  it('has a sky where white is read at 4.5 to 1, down to where the text can end', async () => {
    const { data, info } = await photo();
    const rows = Math.floor(info.height - ROOM * info.width);
    const contrasts: number[] = [];
    // One pixel in seven: the noise of the photo is fine, a bright cloud is not.
    for (let i = 0; i < rows * info.width; i += 7) contrasts.push(1.05 / (luminance(data[i * 3]!, data[i * 3 + 1]!, data[i * 3 + 2]!) + 0.05));
    contrasts.sort((a, b) => a - b);
    expect(contrasts[Math.floor(contrasts.length * 0.001)]!).toBeGreaterThanOrEqual(4.5);
  });
});
