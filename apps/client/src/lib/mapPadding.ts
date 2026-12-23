/**
 * TG-106: where the booking map frames the trip.
 *
 * The camera fitted the route with 60 pt on every side, so the half of the map
 * under the sheet held part of it (light mode lost the destination, dark mode
 * the pickup). The trip is now fitted into the band the rider sees: between the
 * bottom of the address card and the top of the sheet. Every number is in the
 * booking screen's coordinates, which the map fills.
 */

import { MAP_ORNAMENT_STRIP } from '@tricigo/utils';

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

/**
 * The tallest the booking sheet may be with the keyboard closed: half the screen, and
 * never into the Mapbox logo's 44 pt strip under the address card (TG-8 sweep: a 480 pt
 * phone with large text). Its list scrolls.
 */
export function bookingSheetMaxHeight(mapHeight: number, topBarBottom: number): number {
  return Math.max(0, Math.min(mapHeight / 2, mapHeight - topBarBottom - MAP_ORNAMENT_STRIP));
}

/** The tallest a delivery sheet may be and still leave the band for the trip. */
export function deliverySheetMaxHeight(mapHeight: number, topReserved: number): number {
  return Math.max(0, mapHeight - topReserved - (MAP_BAND_MIN + 2 * MAP_PAD));
}

/**
 * The shortest a sheet on the keyboard may be and still hold its handle, the field
 * being typed in and the request button (24 + 56 + 56, rounded up). Below it the
 * address card gives its room instead (TG8-03).
 */
export const KEYBOARD_SHEET_MIN = 160;

export interface KeyboardSheetLayout {
  /** The tallest the sheet may be. */
  maxHeight: number;
  /** The address card steps aside while the keyboard is open (it comes back when it closes). */
  hideTopBar: boolean;
}

/**
 * A sheet raised `raised` points by the keyboard (TG-84, TG8-03): half the screen at
 * most, and always the Mapbox logo's 44 pt strip (MAP_ORNAMENT_STRIP) between the
 * sheet and what covers the map's top. That cover is the address card (its bottom,
 * measured); when keeping it would leave less than KEYBOARD_SHEET_MIN, the card
 * steps aside and the cover is only the status bar. The form scrolls inside.
 */
export function keyboardSheetLayout(m: { mapHeight: number; raised: number; topInset: number; topBarBottom: number | null | undefined }): KeyboardSheetLayout {
  const half = m.mapHeight / 2;
  const free = (top: number) => Math.max(0, Math.min(half, m.mapHeight - m.raised - top - MAP_ORNAMENT_STRIP));
  const card = typeof m.topBarBottom === 'number' && Number.isFinite(m.topBarBottom) ? m.topBarBottom : m.topInset;
  const withCard = free(card);
  if (withCard >= KEYBOARD_SHEET_MIN || withCard >= half) return { maxHeight: withCard, hideTopBar: false };
  return { maxHeight: free(m.topInset), hideTopBar: true };
}

/** The tallest a sheet on the keyboard may be (see keyboardSheetLayout). */
export function keyboardSheetMaxHeight(mapHeight: number, raised: number, topInset: number, topBarBottom?: number | null): number {
  return keyboardSheetLayout({ mapHeight, raised, topInset, topBarBottom: topBarBottom ?? topInset }).maxHeight;
}
