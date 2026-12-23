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

// ------------------------------------------------------------
// TG-8 cycle 3: one order of priorities for every sheet or panel over the booking map.
//  1. Every action and field stays reachable: a sheet never gets less than its fixed
//     content (handle, paddings, notices, footer, the list's fade), measured on screen,
//     plus one usable row; what does not fit scrolls.
//  2. Then the Mapbox logo's strip stays free, by capping the sheet.
//  3. When the window cannot hold both, the cap is dropped: the sheet is as tall as on
//     master, and the ornaments take what is left (placeMapOrnaments).
// ------------------------------------------------------------

/** One usable row of a sheet's list: a vehicle card, or a 44 pt field with its margins. */
export const SHEET_USABLE_ROW = 56;

/**
 * How tall master let the booking sheet be (before TG-8): half the screen; on the
 * Android keyboard also never into the status bar; a delivery's form its own limit.
 */
export function masterBookingSheetMax(m: { mapHeight: number; raised: number; topInset: number; android: boolean; deliveryMax: number | null }): number {
  if (m.raised === 0 && m.deliveryMax != null) return m.deliveryMax;
  if (m.android && m.raised > 0) return keyboardSheetMaxHeight(m.mapHeight, m.raised, m.topInset);
  return m.mapHeight / 2;
}

export interface SheetRoom {
  /** The tallest the sheet may be (Infinity: no limit). */
  maxHeight: number;
  /** The address card steps aside while the keyboard is open. */
  hideTopBar: boolean;
  /** Whether the logo's strip is left free between the sheet at its tallest and the top cover. */
  stripFree: boolean;
}

/**
 * The tallest a sheet over the booking map may be, in the order above. `need` is the
 * sheet's measured fixed content plus its fade and SHEET_USABLE_ROW; `null` while it is
 * not measured, which gives master's height. `raised`: how far the keyboard lifts it.
 * `canHideCard`: with the keyboard open the address card may step aside to make room.
 */
export function sheetRoom(m: {
  mapHeight: number;
  raised: number;
  topInset: number;
  topBarBottom: number | null | undefined;
  masterMax: number;
  need: number | null | undefined;
  canHideCard: boolean;
}): SheetRoom {
  // Whole points, rounded down: a fraction of a point must not eat into the strip.
  const free = (top: number) => m.mapHeight - m.raised - top - MAP_ORNAMENT_STRIP;
  const strip = (top: number) => Math.max(0, Math.floor(free(top)));
  const card = typeof m.topBarBottom === 'number' && Number.isFinite(m.topBarBottom) ? m.topBarBottom : m.topInset;
  const master: SheetRoom = { maxHeight: m.masterMax, hideTopBar: false, stripFree: m.masterMax <= free(card) };
  if (typeof m.need !== 'number' || !Number.isFinite(m.need)) return { ...master, stripFree: false };
  const withCard = Math.min(m.masterMax, strip(card));
  if (withCard >= m.need) return { maxHeight: withCard, hideTopBar: false, stripFree: withCard <= free(card) };
  if (m.canHideCard) {
    const noCard = Math.min(m.masterMax, strip(m.topInset));
    if (noCard >= m.need) return { maxHeight: noCard, hideTopBar: true, stripFree: noCard <= free(m.topInset) };
  }
  return master;
}
