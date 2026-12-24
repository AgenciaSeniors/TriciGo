/**
 * From this font size setting on, a row made for normal text has no room for
 * all of its parts, and the screen changes its layout instead of cutting words.
 * At 360 dp the longest category of the search («Restaurantes», 69 of 83 dp)
 * stops fitting right there.
 */
export const LARGE_TEXT_SCALE = 1.2;

/** Whether the person's font size setting (`useWindowDimensions().fontScale`) needs the large-text layout. */
export function isLargeText(fontScale: number): boolean {
  return fontScale >= LARGE_TEXT_SCALE;
}
