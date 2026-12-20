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

/** Pick the higher WCAG contrast for an opaque #RRGGBB background. */
export function readableTextOn(bg: string): string {
  const fill = luminance(bg);
  const darkRatio = (Math.max(fill, darkLuminance) + 0.05) / (Math.min(fill, darkLuminance) + 0.05);
  const lightRatio = 1.05 / (fill + 0.05);
  return darkRatio >= lightRatio ? dark : light;
}
