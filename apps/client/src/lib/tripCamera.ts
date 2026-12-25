// ============================================================
// What the rider's map frames in each moment of the ride (TG-8).
//
// The camera used to chase the driver at street level, tilted and turned with
// every heading: during the trip neither the route nor the destination fitted in
// it, on the way to the pickup the pickup was left out, and the SOS button sat on
// top of whatever was in its corner. Eduardo approved a flat, north-up map that
// shows the vehicle and where it is going. This works out that frame:
//
//   on the way, and at the pickup   the vehicle and the pickup
//   during the trip                 the vehicle, what is left, the destination
//   at the destination              the vehicle and the destination
//   while a driver is looked for    the pickup and the nearest vehicles
//
// Everything has to fit with its marker, clear of the edges, of the SOS button
// and of the banner at the bottom. It is worked out here instead of with the
// SDK's `bounds` and `padding` for two reasons: `bounds` knows coordinates, not
// that a pin stands 50 points above its own, and the two SDKs keep the padding of
// the last move differently.
// ============================================================

import { haversineDistance, type GeoPoint } from '@tricigo/utils';
import { fromWorld, isFinitePoint, toWorld, type ScreenRect } from './mapGeometry';

/** How far a marker reaches from its coordinate, in points. */
export interface MarkerBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FrameItem {
  point: GeoPoint;
  box: MarkerBox;
}

/** What to frame. A function when it depends on the zoom: pins step aside for the vehicle (markerSpacing). */
export type FrameItems = readonly FrameItem[] | ((zoom: number) => readonly FrameItem[]);

export interface MapSize {
  width: number;
  height: number;
}

/** What is drawn over the map, in its own points. */
export interface MapCover {
  /** Height of the banner on the bottom edge. */
  bottom?: number;
  /** The SOS button. It can be partly or entirely outside the map. */
  corner?: ScreenRect | null;
}

export interface TripCamera {
  center: [number, number];
  zoom: number;
}

/** Air between a marker and the edge, or whatever covers the map. */
const MARGIN = 8;
/** A free area smaller than this is not worth framing anything in. */
const MIN_SIDE = 96;
/** Where all of Cuba fits, also on a small map: at 9, a trip to another province left the vehicle out of the screen. */
const MIN_ZOOM = 2;

export const square = (reach: number): MarkerBox => ({ left: reach, right: reach, top: reach, bottom: reach });

const overlaps = (a: ScreenRect, b: ScreenRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/**
 * The rectangles of the map with nothing on top. The SOS button takes a corner, so
 * there are two: the band under it and the band beside it.
 */
export function freeAreas(size: MapSize, cover: MapCover = {}): ScreenRect[] {
  const bottom = Math.max(0, cover.bottom ?? 0);
  const whole: ScreenRect = {
    x: MARGIN,
    y: MARGIN,
    width: size.width - 2 * MARGIN,
    // Never nothing: a banner can be taller than the map that is left.
    height: Math.max(1, size.height - 2 * MARGIN - bottom),
  };
  const { corner } = cover;
  if (!corner || !overlaps(corner, whole)) return [whole];
  const under = corner.y + corner.height + MARGIN;
  const beside = corner.x - MARGIN;
  const areas: ScreenRect[] = [
    { ...whole, y: under, height: whole.y + whole.height - under },
    { ...whole, width: beside - whole.x },
  ].filter((area) => area.width >= MIN_SIDE && area.height >= MIN_SIDE);
  return areas.length > 0 ? areas : [whole];
}

interface Extent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

const itemsAt = (items: FrameItems, zoom: number) => (typeof items === 'function' ? items(zoom) : items);

/** What the items take up in the world drawn at `zoom`, markers included. */
function extentAt(items: FrameItems, zoom: number): Extent {
  const extent = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const { point, box } of itemsAt(items, zoom)) {
    if (!isFinitePoint(point)) continue;
    const { x, y } = toWorld(point, zoom);
    extent.minX = Math.min(extent.minX, x - box.left);
    extent.maxX = Math.max(extent.maxX, x + box.right);
    extent.minY = Math.min(extent.minY, y - box.top);
    extent.maxY = Math.max(extent.maxY, y + box.bottom);
  }
  return extent;
}

const fits = (e: Extent, area: ScreenRect) => e.maxX - e.minX <= area.width && e.maxY - e.minY <= area.height;

/**
 * Where to frame, and with what. From the furthest zoom every point is in one place: if the
 * markers do not fit there, they fit nowhere, and going out until they do ends in a map of
 * the world. That is a small phone with large letters and the banner up, or a split screen:
 * there the markers count for half of the free area at most, and the rest is for the streets.
 */
function framings(items: FrameItems, size: MapSize, cover: MapCover): Array<{ area: ScreenRect; items: FrameItems }> {
  const all = extentAt(items, MIN_ZOOM);
  const areas = freeAreas(size, cover);
  const roomy = areas.filter((area) => fits(all, area));
  if (roomy.length > 0) return roomy.map((area) => ({ area, items }));
  return areas.map((area) => {
    const share = Math.max(0, Math.min(area.width / (all.maxX - all.minX), area.height / (all.maxY - all.minY)) / 2);
    return {
      area,
      items: (zoom: number) => itemsAt(items, zoom).map(({ point, box }) => ({
        point,
        box: { left: box.left * share, right: box.right * share, top: box.top * share, bottom: box.bottom * share },
      })),
    };
  });
}

function frameIn(items: FrameItems, area: ScreenRect, size: MapSize, maxZoom: number): TripCamera {
  let zoom = maxZoom;
  if (!fits(extentAt(items, zoom), area)) {
    let low = MIN_ZOOM;
    let high = maxZoom;
    for (let i = 0; i < 24; i++) {
      const middle = (low + high) / 2;
      if (fits(extentAt(items, middle), area)) low = middle;
      else high = middle;
    }
    zoom = low;
  }
  const e = extentAt(items, zoom);
  // The middle of the content goes to the middle of the free area, not of the map.
  const center = fromWorld({
    x: (e.minX + e.maxX) / 2 + size.width / 2 - (area.x + area.width / 2),
    y: (e.minY + e.maxY) / 2 + size.height / 2 - (area.y + area.height / 2),
  }, zoom);
  return { center: [center.longitude, center.latitude], zoom };
}

/** The closest camera that shows every item, in the free area where they fit best. */
export function frameItems(
  items: FrameItems,
  size: MapSize,
  cover: MapCover,
  maxZoom: number,
): TripCamera | null {
  if (!(size.width > 0) || !(size.height > 0)) return null;
  if (extentAt(items, maxZoom).minX === Infinity) return null;
  return framings(items, size, cover)
    .map((framing) => frameIn(framing.items, framing.area, size, maxZoom))
    .reduce((best, next) => (next.zoom > best.zoom + 1e-6 ? next : best));
}

/** Whether the camera already shows every item clear of what covers the map. */
export function showsItems(camera: TripCamera, items: FrameItems, size: MapSize, cover: MapCover): boolean {
  const center = toWorld({ longitude: camera.center[0], latitude: camera.center[1] }, camera.zoom);
  const left = center.x - size.width / 2;
  const top = center.y - size.height / 2;
  return framings(items, size, cover).some(({ area, items: framed }) => {
    const e = extentAt(framed, camera.zoom);
    return e.minX - left >= area.x - 1 && e.maxX - left <= area.x + area.width + 1
      && e.minY - top >= area.y - 1 && e.maxY - top <= area.y + area.height + 1;
  });
}

/**
 * The nearest of `others`, `most` at the most, that can be seen with `anchor` without going
 * further out than `minZoom`: the rest would show the city and hide the street.
 */
export function nearestThatFit(
  anchor: FrameItem,
  others: readonly FrameItem[],
  size: MapSize,
  cover: MapCover,
  minZoom: number,
  most: number,
): FrameItem[] {
  const chosen: FrameItem[] = [];
  const byDistance = others
    .filter((item) => isFinitePoint(item.point))
    .map((item) => ({ item, metres: haversineDistance(anchor.point, item.point) }))
    .sort((a, b) => a.metres - b.metres);
  for (const { item } of byDistance) {
    if (chosen.length >= most) break;
    // The closest camera allowed is `minZoom` itself: it fits there or it does not.
    const tight = frameItems([anchor, ...chosen, item], size, cover, minZoom);
    if (tight && tight.zoom >= minZoom) chosen.push(item);
  }
  return chosen;
}

/** The camera moves closer only when it gains this much; every sample would be a tremble. */
const CLOSER_BY = 0.6;

/**
 * The camera after a new position. It stays still while everything is in view, so the
 * vehicle is what moves; it moves when something is about to leave, or when there is
 * clearly room to come closer.
 */
export function nextCamera(
  current: TripCamera | null,
  items: FrameItems,
  size: MapSize,
  cover: MapCover,
  maxZoom: number,
): TripCamera | null {
  const best = frameItems(items, size, cover, maxZoom);
  if (!best || !current) return best;
  const still = showsItems(current, items, size, cover) && best.zoom - current.zoom < CLOSER_BY && current.zoom <= maxZoom;
  return still ? current : best;
}
