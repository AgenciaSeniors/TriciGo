/**
 * TG-106: where the booking map frames the trip.
 *
 * The camera fitted the route with 60 pt on every side, so the half of the map
 * under the sheet held part of it (light mode lost the destination, dark mode
 * the pickup). The trip is now fitted into the band the rider sees: between the
 * bottom of the address card and the top of the sheet. Every number is in the
 * booking screen's coordinates, which the map fills.
 */

/** The smallest band (after the paddings) worth framing the trip in. */
export const MAP_BAND_MIN = 120;
/** Space between the fitted trip and the address card or the sheet. */
export const MAP_PAD = 16;

export type MapFitPadding = { top: number; bottom: number } | 'hold';

/**
 * `{ top, bottom }`: fit the trip between them. `'hold'`: the band is too small
 * (the keyboard is open, a very short screen); keep the last framing.
 * `null`: not measured yet; the map keeps its own padding.
 */
export function bookingMapPadding(m: {
  mapHeight: number | null | undefined;
  topReserved: number | null | undefined;
  sheetTop: number | null | undefined;
}): MapFitPadding | null {
  const { mapHeight, topReserved, sheetTop } = m;
  if (![mapHeight, topReserved, sheetTop].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    return null;
  }
  const top = (topReserved as number) + MAP_PAD;
  const bottom = (mapHeight as number) - (sheetTop as number) + MAP_PAD;
  if ((mapHeight as number) - top - bottom < MAP_BAND_MIN) return 'hold';
  return { top: Math.round(top), bottom: Math.round(bottom) };
}

/** The tallest a delivery sheet may be and still leave the band for the trip. */
export function deliverySheetMaxHeight(mapHeight: number, topReserved: number): number {
  return Math.max(0, mapHeight - topReserved - (MAP_BAND_MIN + 2 * MAP_PAD));
}

/**
 * The tallest a sheet raised `raised` points by the keyboard may be: half the
 * screen, and on a short phone what is left under the status bar (TG-84).
 */
export function keyboardSheetMaxHeight(mapHeight: number, raised: number, topInset: number): number {
  return Math.max(0, Math.min(mapHeight / 2, mapHeight - raised - topInset));
}
