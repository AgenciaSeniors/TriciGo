/**
 * TG-106: where the booking map frames the trip.
 *
 * The camera fitted the route with 60 pt on every side, so the half of the map
 * under the sheet held part of it (light mode lost the destination, dark mode
 * the pickup). The trip is now fitted into the band the rider sees: between the
 * bottom of the address card and the top of the sheet. Every number is in the
 * booking screen's coordinates, which the map fills.
 */

import { MAP_PICKUP_SIZE, type GeoPoint } from '@tricigo/utils';
import { DROP_SIZE } from './dropShape';
import { isFinitePoint } from './mapGeometry';

/** The smallest band (after the paddings) worth framing the trip in. */
export const MAP_BAND_MIN = 120;
/** Space between the fitted trip and the address card or the sheet. */
export const MAP_PAD = 16;
/** What the points of the trip keep of that band when its pins ask for room too. */
const TRIP_BAND_MIN = 88;
/** Air between a pin and the address card. */
const PIN_AIR = 8;
/** The distance of the trip, or the hint about moving a pin, floats over the sheet up to here. */
export const OVER_SHEET = 40;

/** How far the pins of a trip reach past its points, north and south. */
export interface PinReach { top: number; bottom: number }

/**
 * The drop of the destination stands 51 points over its point and the disc of the pickup is
 * around it. A pin that is not the farthest one counts with what it sticks out from its place
 * in the smallest band.
 */
export function tripPinReach({ pickup, dropoff, stops }: { pickup: GeoPoint | null; dropoff: GeoPoint | null; stops: readonly GeoPoint[] }): PinReach {
  const disc = MAP_PICKUP_SIZE.disc / 2;
  const pins = [
    { at: pickup, up: disc, down: disc },
    ...stops.map((at) => ({ at, up: disc, down: disc })),
    { at: dropoff, up: DROP_SIZE.height, down: 0 },
  ].filter((pin): pin is { at: GeoPoint; up: number; down: number } => isFinitePoint(pin.at));
  if (pins.length === 0) return { top: 0, bottom: 0 };
  const lat = pins.map((pin) => pin.at.latitude);
  const north = Math.max(...lat);
  const span = north - Math.min(...lat);
  let top = 0;
  let bottom = 0;
  for (const { at, up, down } of pins) {
    const fromTop = span > 0 ? ((north - at.latitude) / span) * TRIP_BAND_MIN : 0;
    top = Math.max(top, up - fromTop);
    bottom = Math.max(bottom, down - (span > 0 ? TRIP_BAND_MIN - fromTop : 0));
  }
  return { top, bottom };
}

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
  /** Without it only the points of the trip are fitted. */
  reach?: PinReach;
}): MapFitPadding | null {
  const { mapHeight, topReserved, sheetTop, reach } = m;
  if (![mapHeight, topReserved, sheetTop].every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    return null;
  }
  const top = (topReserved as number) + MAP_PAD;
  const bottom = (mapHeight as number) - (sheetTop as number) + MAP_PAD;
  const band = (mapHeight as number) - top - bottom;
  if (band < MAP_BAND_MIN) return 'hold';
  if (!reach) return { top: Math.round(top), bottom: Math.round(bottom) };
  // The pins ask for the rest; on a small screen they share what there is.
  const forTop = Math.max(0, reach.top + PIN_AIR - MAP_PAD);
  const forBottom = Math.max(0, reach.bottom + OVER_SHEET - MAP_PAD);
  const share = Math.min(1, (band - TRIP_BAND_MIN) / (forTop + forBottom || 1));
  return { top: Math.round(top + forTop * share), bottom: Math.round(bottom + forBottom * share) };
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
