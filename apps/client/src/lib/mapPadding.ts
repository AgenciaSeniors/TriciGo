/**
 * TG-106: where the booking map frames the trip.
 *
 * The camera fitted the route with 60 pt on every side, so the half of the map
 * under the sheet held part of it (light mode lost the destination, dark mode
 * the pickup). The trip is now fitted into the band the rider sees: between the
 * bottom of the address card and the top of the sheet. Every number is in the
 * booking screen's coordinates, which the map fills.
 */

import { MAP_ORNAMENT_STRIP, MAP_PICKUP_SIZE, type GeoPoint } from '@tricigo/utils';
import { DROP_SIZE } from './dropShape';
import { isFinitePoint } from './mapGeometry';

/** What the points of the trip keep between them once its pins have their room. */
const TRIP_MIN = 56;
/** On a phone with no room for everything, how small the trip may get before its pins give way. */
const TRIP_FLOOR = 24;
/** Less than this between the card and the sheet is no map at all: the sheet is on the keyboard. */
const STRIP_FLOOR = 64;
/** Air between a pin and the address card. */
const PIN_AIR = 8;
/** The distance of the trip, or the hint about moving a pin, floats over the sheet up to here. */
export const OVER_SHEET = 40;
const DISC = MAP_PICKUP_SIZE.disc / 2;
/**
 * The map a trip needs between the address card and the sheet to show both of its ends whole: the
 * drop under the card, the trip, and the disc of the pickup over the distance.
 */
export const MAP_STRIP = Math.ceil(PIN_AIR + DROP_SIZE.height + TRIP_MIN + DISC + OVER_SHEET);
/** The least a sheet shows over what is fixed at its bottom: a vehicle and a half. */
const SHEET_LIST_MIN = 144;
/** Less list than this is less than one vehicle: what is over the button goes into the list. */
const SHEET_LIST_FLOOR = 72;

/** How far the pins of a trip reach past its points, north and south. */
export interface PinReach { top: number; bottom: number }

/**
 * The drop of the destination stands 51 points over its point and the disc of the pickup is
 * around it. A pin that is not the farthest one counts with what it sticks out from its place
 * in the smallest trip.
 */
export function tripPinReach({ pickup, dropoff, stops }: { pickup: GeoPoint | null; dropoff: GeoPoint | null; stops: readonly GeoPoint[] }): PinReach {
  const pins = [
    { at: pickup, up: DISC, down: DISC },
    ...stops.map((at) => ({ at, up: DISC, down: DISC })),
    { at: dropoff, up: DROP_SIZE.height, down: 0 },
  ].filter((pin): pin is { at: GeoPoint; up: number; down: number } => isFinitePoint(pin.at));
  if (pins.length === 0) return { top: 0, bottom: 0 };
  const lat = pins.map((pin) => pin.at.latitude);
  const north = Math.max(...lat);
  const span = north - Math.min(...lat);
  let top = 0;
  let bottom = 0;
  for (const { at, up, down } of pins) {
    const fromTop = span > 0 ? ((north - at.latitude) / span) * TRIP_MIN : 0;
    top = Math.max(top, up - fromTop);
    bottom = Math.max(bottom, down - (span > 0 ? TRIP_MIN - fromTop : 0));
  }
  return { top, bottom };
}

export type MapFitPadding = { top: number; bottom: number } | 'hold';

/**
 * `{ top, bottom }`: fit the trip between them, with its pins in full view.
 * `'hold'`: there is no map between the card and the sheet; keep the last framing.
 * `null`: not measured yet; the map keeps its own padding.
 */
export function bookingMapPadding(m: {
  mapHeight: number | null | undefined;
  topReserved: number | null | undefined;
  sheetTop: number | null | undefined;
  reach: PinReach;
}): MapFitPadding | null {
  const { mapHeight, topReserved, sheetTop, reach } = m;
  if (![mapHeight, topReserved, sheetTop].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    return null;
  }
  const strip = (sheetTop as number) - (topReserved as number);
  if (strip < STRIP_FLOOR) return 'hold';
  const above = reach.top + PIN_AIR;
  // On a phone with no room for everything the distance goes over the trip first; then the pins share.
  const below = Math.max(reach.bottom + PIN_AIR, Math.min(reach.bottom + OVER_SHEET, strip - TRIP_FLOOR - above));
  const share = Math.min(1, (strip - TRIP_FLOOR) / (above + below));
  return {
    top: Math.round((topReserved as number) + above * share),
    bottom: Math.round((mapHeight as number) - (sheetTop as number) + below * share),
  };
}

/**
 * The tallest the sheet may be and still leave the trip its strip of map: half the screen, or all
 * there is for the long form of a delivery. With stops, or large letters, the address card is tall
 * and the sheet gives way, down to a vehicle and a half over what does not scroll in it (`fixed`: the
 * handle, the button and the notices over it). That stops at half the screen, or at `fixed` if it is
 * taller: the button is always on the screen. The notice of a balance that is too short is up to 272
 * points tall: counted as a button alone, the list was gone and "Solicitar viaje" off the screen.
 */
export function bookingSheetMaxHeight({ mapHeight, topReserved, isDelivery, fixed }: { mapHeight: number; topReserved: number; isDelivery: boolean; fixed: number }): number {
  const room = mapHeight - topReserved - MAP_STRIP;
  return Math.max(isDelivery ? room : Math.min(room, mapHeight / 2), Math.min(SHEET_LIST_MIN + fixed, Math.max(mapHeight / 2, fixed)));
}

/** The request button with its margin, whatever the size of the letters. */
export const SHEET_BUTTON = 64;

/**
 * The tallest a sheet may be and leave, between it and what covers the map down to `top`, the strip
 * of the Mapbox logo and the "i", which Mapbox's terms want in view. `raised`: by the keyboard.
 * Whole points, rounded down: a fraction must not eat into the strip.
 */
function heightUnderLogo(mapHeight: number, top: number, raised = 0): number {
  return Math.floor(mapHeight - raised - top - MAP_ORNAMENT_STRIP);
}

/**
 * The sheet when it says that the balance is too short, in a notice of `notice` points (0: it does
 * not). It is fixed over the button, where it is always seen, while the list keeps room for a
 * vehicle. Large letters or a short phone leave none, and what is in the list (the vehicles, the
 * ways to pay, the promo code) could not be reached: then the notice goes first in the list, and the
 * sheet is as tall as before up to half the screen. `fixed`: the handle, the button and the bottom of
 * the phone.
 *
 * `line`: what is said between the notice and the button now: that there is no connection, or why a tap
 * failed. It comes and goes, and the notice must not come and go with it: its place is the one that is
 * good with the line and without it. `offlineLine` is how tall the line of the connection will be, known
 * before it comes. `inListAlready`: a line that was not foreseen moved the notice, which stays there.
 *
 * Three stops, or large letters on a short phone, leave the trip no strip of map. The Mapbox logo
 * still keeps its own (44 points) while the button is on the screen and the list shows a vehicle: the
 * sheet gives way, and the notice goes into the list if that is what makes the room. When there is no
 * room for both, the sheet stays as tall as it was.
 */
export function bookingSheetLayout({ mapHeight, topReserved, isDelivery, fixed, line, offlineLine = 0, notice, inListAlready = false, largeText = false }: { mapHeight: number; topReserved: number; isDelivery: boolean; fixed: number; line: number; offlineLine?: number; notice: number; inListAlready?: boolean; largeText?: boolean }): { maxHeight: number; noticeInList: boolean } {
  const tallest = (under: number) => bookingSheetMaxHeight({ mapHeight, topReserved, isDelivery, fixed: under });
  const underLogo = heightUnderLogo(mapHeight, topReserved);
  const noRoomOver = (under: number) => {
    const height = tallest(under + notice);
    const need = under + notice + SHEET_LIST_FLOOR;
    return height < need || (height > underLogo && underLogo < need && underLogo >= under + SHEET_LIST_FLOOR);
  };
  const noticeInList = notice > 0 && (inListAlready || noRoomOver(fixed) || noRoomOver(fixed + Math.max(line, offlineLine)));
  const maxHeight = tallest(fixed + line + notice);
  const wanted = noticeInList ? Math.min(maxHeight, Math.max(mapHeight / 2, tallest(fixed + line))) : maxHeight;
  const need = fixed + line + (noticeInList ? 0 : notice) + SHEET_LIST_FLOOR;
  // With large text, keep the fixed feedback below the addresses. The list can scroll
  // with less than a card of room; growing past this boundary hides the sheet's handle.
  // What does not scroll comes first all the same: a shorter sheet puts the button off the screen.
  if (largeText) {
    const wholeCard = need - SHEET_LIST_FLOOR + SHEET_LIST_MIN;
    return { maxHeight: Math.max(fixed + line, Math.min(underLogo, Math.max(wanted, wholeCard))), noticeInList };
  }
  return { maxHeight: underLogo >= need ? Math.min(wanted, underLogo) : wanted, noticeInList };
}

/** One address with letters twice as tall. */
export const ADDRESS_CARD_FLOOR = 96;

/**
 * The tallest the rows of the address card may be with large text, over the booking sheet: they leave
 * it the button, what is said over it (`line`) and some of the list, and the logo its strip. Three
 * stops ask for more than that, and then the rows scroll. `top`: where the card begins.
 */
export function addressCardMaxHeight({ mapHeight, top, fixed, line }: { mapHeight: number; top: number; fixed: number; line: number }): number {
  return Math.max(ADDRESS_CARD_FLOOR, Math.floor(mapHeight - top - fixed - line - SHEET_LIST_FLOOR - MAP_ORNAMENT_STRIP));
}

/** The panel that asks for the pickup, in the sheet's place: all of it scrolls but `fixed`, its edges. No limit when there is no room for the logo's strip. */
export function pickupPanelMaxHeight({ mapHeight, topReserved, fixed }: { mapHeight: number; topReserved: number; fixed: number }): number | undefined {
  const underLogo = heightUnderLogo(mapHeight, topReserved);
  return underLogo >= fixed + SHEET_LIST_FLOOR ? underLogo : undefined;
}

/**
 * The tallest a sheet raised `raised` points by the keyboard may be: half the
 * screen, and on a short phone what is left under the status bar (TG-84).
 */
export function keyboardSheetMaxHeight(mapHeight: number, raised: number, topInset: number): number {
  return Math.max(0, Math.min(mapHeight / 2, mapHeight - raised - topInset));
}

/**
 * The sheet raised by the keyboard, `max` points at most. It leaves the Mapbox logo its strip under
 * the address card, or without the card, which steps aside while the rider types. On a phone too
 * short for a field, the button and the strip, the sheet covers what it needs. `fixed`: what does
 * not scroll in it.
 */
export function keyboardSheetLayout({ mapHeight, raised, topInset, topReserved, max, fixed }: { mapHeight: number; raised: number; topInset: number; topReserved: number; max: number; fixed: number }): { maxHeight: number; hideCard: boolean } {
  const need = fixed + SHEET_LIST_FLOOR;
  for (const [top, hideCard] of [[topReserved, false], [topInset, true]] as const) {
    const room = Math.min(max, heightUnderLogo(mapHeight, top, raised));
    if (room >= need) return { maxHeight: room, hideCard };
  }
  return { maxHeight: max, hideCard: false };
}
