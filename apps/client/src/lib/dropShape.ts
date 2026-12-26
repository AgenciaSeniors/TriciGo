/**
 * The orange drop of the destination, as an SVG (TG-8). The shape is the one Eduardo approved
 * on 2026-12-20; it fills its canvas, so its tip is the middle of the bottom edge.
 *
 * The app's build for the web draws it as it is; the phone draws the PNGs that
 * scripts/generate-rider-map-pins.js makes from it.
 */
export const DROP_SIZE = { width: 36, height: 51 } as const;

// 28 wide and 41 tall, its tip on (0, 0).
const PATH = 'M0 0 C-4 -9 -14 -16 -14 -27 A14 14 0 1 1 14 -27 C14 -16 4 -9 0 0 Z';
const SCALE = 1.15;
const RIM = 2.4;
/** Half a point of shade around the rim: white on a white street has no edge. */
const EDGE = 0.45;

export function dropSvg({ fill, glyph }: { fill: string; glyph: string }): string {
  const { width, height } = DROP_SIZE;
  const tip = height - (RIM / 2 + EDGE) * SCALE;
  const line = (color: string, stroke: number, opacity = 1) =>
    `<path d="${PATH}" fill="none" stroke="${color}" stroke-opacity="${opacity}" stroke-width="${stroke}" stroke-linejoin="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<g transform="translate(${width / 2} ${tip}) scale(${SCALE})">`
    + line('#000000', RIM + 2 * EDGE, 0.28)
    + line(glyph, RIM)
    + `<path d="${PATH}" fill="${fill}"/><circle cx="0" cy="-27" r="5" fill="${glyph}"/>`
    + '</g></svg>';
}
