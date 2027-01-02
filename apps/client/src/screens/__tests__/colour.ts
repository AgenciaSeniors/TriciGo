// Screen tests — colour helpers for TG-103: read the colours react-native-web drew
// (getComputedStyle) and measure WCAG 2.x contrast between them.

export type Rgba = [number, number, number, number];

/** "rgb(r, g, b)", "rgba(r, g, b, a)" or "#rrggbb" → [r, g, b, a]. */
export function parseColour(value: string): Rgba {
  const v = value.trim();
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1]!;
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1) as Rgba;
  }
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(v);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
  throw new Error(`not a colour: ${value}`);
}

/** The opaque colour `fg` makes when drawn over the opaque `bg`. */
export function over(fg: string, bg: string): string {
  const [r, g, b, a] = parseColour(fg);
  const [br, bgg, bb] = parseColour(bg);
  const mix = (f: number, k: number) => Math.round(f * a + k * (1 - a));
  return `rgb(${mix(r, br)}, ${mix(g, bgg)}, ${mix(b, bb)})`;
}

function luminance(value: string): number {
  const [r, g, b] = parseColour(value).map((c, i) => {
    if (i === 3) return c;
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** True when two colours are the same opaque colour, whatever their notation. */
export function sameColour(a: string, b: string): boolean {
  return parseColour(a).join() === parseColour(b).join();
}

/** The screens the notices are drawn over: light, cuban paper, and the dark ones of both apps. */
export const LIGHT_BACKGROUNDS = ['#FFFFFF', '#FFFBF5', '#F9F9F9'];
export const DARK_BACKGROUNDS = ['#0A0E1A', '#0A0A0A', '#171717'];

/** Colours of the old default toast and banners, off the brand palette. */
export const OFF_BRAND = {
  skyBlue: '#0EA5E9',
  green: '#16A34A',
  lightBlue: '#87CEFA',
  tailwindOrange500: '#F97316',
  tailwindOrange600: '#EA580C',
};
