// ============================================================
// What a map shows (TG-8).
//
// On a phone the map of a ride is the whole screen: the header covers its top
// and the sheet the rider drags covers its bottom, up to 90 %. A camera that
// does not know it leaves the driver behind the sheet. The part covered is
// measured on the page, so a taller header (enlarged text, two lines) counts.
// ============================================================

import type { GeoPoint } from '@tricigo/utils';

export interface Insets {
  top: number;
  bottom: number;
}

/** The header of the page and the sheet of a ride. */
export const PAGE_COVERS = '.header-glass, .track-panel';
/** Those, and what the page writes over the map: the minutes left, the bar of the trip. */
export const ALL_COVERS = `${PAGE_COVERS}, [data-covers-map]`;

/** Pixels of the map that are under something else, at its top and at its bottom. */
export function coveredInsets(map: HTMLElement, covers = ALL_COVERS): Insets {
  const box = map.getBoundingClientRect();
  // The strip of the map that shows, in pixels of the screen.
  const first = Math.max(box.top, 0);
  const last = Math.min(box.bottom, window.innerHeight);
  let from = first;
  let to = last;
  const over = [...document.querySelectorAll(covers)]
    .map((cover) => cover.getBoundingClientRect())
    .filter((r) => r.height > 0 && r.right > box.left && r.left < box.right && r.bottom > first && r.top < last);
  const fromTop = (r: DOMRect) => r.top <= first + 1;
  const toBottom = (r: DOMRect) => r.bottom >= last - 1;
  // The header and the sheet hold on to an edge. What the page writes over the map
  // floats in what they leave: its side is the half of that strip it is in.
  for (const r of over) {
    if (fromTop(r)) from = Math.max(from, r.bottom);
    else if (toBottom(r)) to = Math.min(to, r.top);
  }
  const middle = (from + to) / 2;
  for (const r of over) {
    if (fromTop(r) || toBottom(r)) continue;
    if ((r.top + r.bottom) / 2 < middle) from = Math.max(from, r.bottom);
    else to = Math.min(to, r.top);
  }
  return { top: Math.round(from - box.top), bottom: Math.round(box.bottom - to) };
}

/** Room around what the camera shows: half a disc and its rim, and air. */
const ROOM = { top: 34, bottom: 24, side: 40 };
/** Above a drop pin, which stands on its point. */
const PIN_ROOM = 60;
/** What the room may take of a short strip: the rest is for the trip. */
const ROOM_PART = 0.45;
/** Smaller than this there is nothing to see: the sheet is all the way up. */
export const MIN_VIEW_PX = 80;

export interface CameraPadding {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/**
 * The padding of a camera that shows the pins in the part of the map that is
 * not covered. Null when that part is too small: the camera stays where it is.
 * `pinOnTop` is false when a disc, and not a drop pin, is the highest thing.
 */
export function framePadding(
  size: { width: number; height: number },
  covered: Insets,
  pinOnTop = true,
): CameraPadding | null {
  const free = size.height - covered.top - covered.bottom;
  if (free < MIN_VIEW_PX || size.width < MIN_VIEW_PX) return null;
  // In a short strip the room gives way before the pins do.
  const above = pinOnTop ? PIN_ROOM : ROOM.top;
  const part = Math.min(1, (free * ROOM_PART) / (above + ROOM.bottom));
  const side = Math.min(ROOM.side, size.width * 0.2);
  return {
    top: Math.round(covered.top + above * part),
    bottom: Math.round(covered.bottom + ROOM.bottom * part),
    left: Math.round(side),
    right: Math.round(side),
  };
}

/** Whether a drop pin at `pin` stands near the top of what the points take. */
export function standsOnTop(pin: GeoPoint | null | undefined, points: readonly GeoPoint[]): boolean {
  if (!pin || points.length === 0) return false;
  const lat = points.map((p) => p.latitude);
  const south = Math.min(...lat);
  return pin.latitude - south >= (Math.max(...lat) - south) * 0.6;
}

/** The box around some points, as Mapbox takes it: southwest, northeast. */
export function boundsOf(points: readonly GeoPoint[]): [[number, number], [number, number]] | null {
  if (points.length === 0) return null;
  const lat = points.map((p) => p.latitude);
  const lng = points.map((p) => p.longitude);
  return [[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]];
}
