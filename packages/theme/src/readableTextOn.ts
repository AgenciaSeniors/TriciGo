import { colors } from './colors';

function luminance(hex: string): number {
  const linear = (offset: number) => {
    const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

const dark = colors.neutral[950];
const light = colors.brand.white;
const darkLuminance = luminance(dark);

const HEX6 = /^#[0-9a-f]{6}$/i;

/**
 * Pick the higher WCAG contrast for an opaque #RRGGBB background.
 * Any other format (#RGB, rgba(), a color name) throws instead of answering from garbage.
 */
export function readableTextOn(bg: string): string {
  if (!HEX6.test(bg)) throw new TypeError(`readableTextOn expects an opaque #RRGGBB color, got "${bg}"`);
  const fill = luminance(bg);
  const darkRatio = (Math.max(fill, darkLuminance) + 0.05) / (Math.min(fill, darkLuminance) + 0.05);
  const lightRatio = 1.05 / (fill + 0.05);
  return darkRatio >= lightRatio ? dark : light;
}
