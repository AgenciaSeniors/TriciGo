// ============================================================
// What the rider's map frames (TG-8): the arithmetic, over the whole range of
// maps, trips and things on top of the map.
// ============================================================

import { describe, expect, it } from 'vitest';
import type { GeoPoint } from '@tricigo/utils';
import { toWorld, type ScreenRect } from '../mapGeometry';
import { frameItems, freeAreas, nearestThatFit, nextCamera, showsItems, square, type FrameItem, type MapCover, type MapSize, type TripCamera } from '../tripCamera';

const CAPITOLIO: GeoPoint = { latitude: 23.1352, longitude: -82.3597 };
const HOTEL_NACIONAL: GeoPoint = { latitude: 23.1428, longitude: -82.3829 };
const AIRPORT: GeoPoint = { latitude: 22.9892, longitude: -82.4091 };
const VARADERO: GeoPoint = { latitude: 23.1558, longitude: -81.2404 };
const PINAR_DEL_RIO: GeoPoint = { latitude: 22.4175, longitude: -83.6981 };
const MAISI: GeoPoint = { latitude: 20.2436, longitude: -74.1508 };
const DROP = { left: 18, right: 18, top: 50, bottom: 2 };

/** Written again here on purpose: where a marker lands on the phone with that camera. */
function onScreen(camera: TripCamera, item: FrameItem, size: MapSize): ScreenRect {
  const c = toWorld({ longitude: camera.center[0], latitude: camera.center[1] }, camera.zoom);
  const p = toWorld(item.point, camera.zoom);
  return {
    x: p.x - c.x + size.width / 2 - item.box.left,
    y: p.y - c.y + size.height / 2 - item.box.top,
    width: item.box.left + item.box.right,
    height: item.box.top + item.box.bottom,
  };
}
const touch = (a: ScreenRect, b: ScreenRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The phones that matter: 360 dp wide with 16 of margin, and an iPhone. The SOS button is
// 56 points, 16 from the right of the screen, and how far down depends on the status bar.
const PHONES: Array<{ name: string; size: MapSize; cover: MapCover }> = [
  { name: '360 dp', size: { width: 328, height: 320 }, cover: { corner: { x: 256, y: 20, width: 56, height: 56 } } },
  { name: '360 dp, banner', size: { width: 328, height: 320 }, cover: { corner: { x: 256, y: 20, width: 56, height: 56 }, bottom: 72 } },
  { name: 'iPhone', size: { width: 358, height: 338 }, cover: { corner: { x: 286, y: 55, width: 56, height: 56 } } },
  { name: 'a card pushed the map down', size: { width: 328, height: 320 }, cover: { corner: { x: 256, y: -190, width: 56, height: 56 } } },
];

describe.each(PHONES)('$name', ({ size, cover }) => {
  const trips: Array<[string, GeoPoint, GeoPoint]> = [
    ['across the centre', CAPITOLIO, HOTEL_NACIONAL],
    ['the other way', HOTEL_NACIONAL, CAPITOLIO],
    ['to the airport', CAPITOLIO, AIRPORT],
    ['two corners', CAPITOLIO, { latitude: 23.1361, longitude: -82.3601 }],
    ['the same place', CAPITOLIO, CAPITOLIO],
    // Review of #2074: it stopped at zoom 9 and left the vehicle and the destination out of the map.
    ['to another province', CAPITOLIO, VARADERO],
    ['from one end of the island to the other', PINAR_DEL_RIO, MAISI],
  ];

  it.each(trips)('every marker is whole and clear of the SOS button: %s', (_name, from, to) => {
    const items: FrameItem[] = [{ point: from, box: square(56) }, { point: to, box: DROP }];
    const camera = frameItems(items, size, cover, 16.5)!;
    const covered: ScreenRect[] = [
      ...(cover.corner ? [cover.corner] : []),
      { x: 0, y: size.height - (cover.bottom ?? 0), width: size.width, height: cover.bottom ?? 0 },
    ];
    for (const item of items) {
      const box = onScreen(camera, item, size);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height);
      for (const cover_ of covered) expect(touch(box, cover_)).toBe(false);
    }
    expect(camera.zoom).toBeLessThanOrEqual(16.5);
    expect(showsItems(camera, items, size, cover)).toBe(true);
  });
});

describe('a map too short for its markers', () => {
  // 360 × 640 with large system letters: 40 % of the window, and a banner of two lines. Then a split screen.
  const SHORT: Array<{ name: string; size: MapSize; cover: MapCover; farthest: number }> = [
    { name: 'large letters', size: { width: 328, height: 256 }, cover: { corner: { x: 260, y: 12, width: 56, height: 56 }, bottom: 118 }, farthest: 12 },
    { name: 'split screen', size: { width: 328, height: 200 }, cover: { corner: { x: 260, y: 12, width: 56, height: 56 }, bottom: 98 }, farthest: 12 },
    // Six points of map are left: nothing to read there, but nothing broken either.
    { name: 'a sliver', size: { width: 328, height: 120 }, cover: { corner: { x: 260, y: 12, width: 56, height: 56 }, bottom: 98 }, farthest: 8 },
  ];
  // The vehicle with its minutes above and the drop beside it: 134 points of markers.
  const VEHICLE = { left: 26, right: 26, top: 84, bottom: 26 };
  const BESIDE = { left: 60, right: 0, top: 50, bottom: 50 };

  it.each(SHORT)('keeps the streets and both points in sight, not the whole world: $name', ({ size, cover, farthest }) => {
    for (const [from, to, atLeast] of [[HOTEL_NACIONAL, HOTEL_NACIONAL, 16.5], [CAPITOLIO, HOTEL_NACIONAL, farthest]] as const) {
      const items: FrameItem[] = [{ point: from, box: VEHICLE }, { point: to, box: BESIDE }];
      const camera = frameItems(items, size, cover, 16.5)!;
      expect(camera.zoom).toBeGreaterThanOrEqual(atLeast);
      for (const { point } of items) {
        const at = onScreen(camera, { point, box: square(0) }, size);
        expect(at.x).toBeGreaterThan(0);
        expect(at.x).toBeLessThan(size.width);
        expect(at.y).toBeGreaterThan(0);
        expect(at.y).toBeLessThan(size.height - cover.bottom!);
      }
      // And it is a frame like any other: the map does not move again while nothing does.
      expect(showsItems(camera, items, size, cover)).toBe(true);
      expect(nextCamera(camera, items, size, cover, 16.5)).toBe(camera);
    }
  });

  it('a place where they do fit goes first, even if it is seen from further away', () => {
    // Beside the button there are 228 points of height; under it, 100 that come closer with the markers cut.
    const size = { width: 328, height: 256 };
    const cover = { corner: { x: 260, y: 80, width: 56, height: 56 } };
    const items: FrameItem[] = [{ point: CAPITOLIO, box: VEHICLE }, { point: HOTEL_NACIONAL, box: BESIDE }];
    const camera = frameItems(items, size, cover, 16.5)!;
    for (const item of items) {
      const box = onScreen(camera, item, size);
      expect(box.x + box.width).toBeLessThanOrEqual(260);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(256);
    }
  });
});

describe('the free areas', () => {
  it('are the band under the SOS button and the one beside it', () => {
    const areas = freeAreas({ width: 328, height: 320 }, { corner: { x: 256, y: 20, width: 56, height: 56 } });
    expect(areas).toEqual([
      { x: 8, y: 84, width: 312, height: 228 },
      { x: 8, y: 8, width: 240, height: 304 },
    ]);
  });

  it('a button that is not on the map takes nothing', () => {
    expect(freeAreas({ width: 328, height: 320 }, { corner: { x: 256, y: -90, width: 56, height: 56 } })).toHaveLength(1);
    expect(freeAreas({ width: 328, height: 320 }, { corner: null })).toHaveLength(1);
  });

  it('a map too small to choose keeps all of it', () => {
    expect(freeAreas({ width: 160, height: 150 }, { corner: { x: 90, y: 20, width: 56, height: 56 } }))
      .toEqual([{ x: 8, y: 8, width: 144, height: 134 }]);
  });
});

describe('the camera while the vehicle moves', () => {
  const { size, cover } = PHONES[0]!;
  const along = (t: number): GeoPoint => ({
    latitude: CAPITOLIO.latitude + (HOTEL_NACIONAL.latitude - CAPITOLIO.latitude) * t,
    longitude: CAPITOLIO.longitude + (HOTEL_NACIONAL.longitude - CAPITOLIO.longitude) * t,
  });

  it('stands still most of the trip, always with the vehicle and the destination in it', () => {
    let camera: TripCamera | null = null;
    let moves = 0;
    const zooms: number[] = [];
    // 2.5 km at 30 km/h, a sample every three seconds.
    for (let i = 0; i <= 100; i++) {
      const items = [{ point: along(i / 100), box: square(30) }, { point: HOTEL_NACIONAL, box: DROP }];
      const next: TripCamera = nextCamera(camera, items, size, cover, 16.5)!;
      if (next !== camera) {
        moves += 1;
        zooms.push(next.zoom);
      }
      camera = next;
      expect(showsItems(camera, items, size, cover)).toBe(true);
    }
    expect(moves).toBeLessThanOrEqual(9);
    // It only comes closer: a map that zooms in and out makes people dizzy.
    expect(zooms).toEqual([...zooms].sort((a, b) => a - b));
  });

  it('is there from the first position, and there is none without a size', () => {
    const items = [{ point: CAPITOLIO, box: square(30) }];
    expect(nextCamera(null, items, size, cover, 16.5)).toMatchObject({ zoom: 16.5 });
    expect(nextCamera(null, items, { width: 0, height: 320 }, cover, 16.5)).toBeNull();
    expect(nextCamera(null, [], size, cover, 16.5)).toBeNull();
  });

  it('ignores a coordinate that is not a number', () => {
    const items = [{ point: CAPITOLIO, box: square(30) }, { point: { latitude: Number.NaN, longitude: 0 }, box: square(30) }];
    expect(frameItems(items, size, cover, 16.5)).toMatchObject({ zoom: 16.5 });
  });
});

describe('the vehicles that go with the pickup in the map of the search', () => {
  const SIZE: MapSize = { width: 328, height: 150 };
  const pickup: FrameItem = { point: CAPITOLIO, box: square(24) };
  const away = (km: number): FrameItem => ({ point: { latitude: CAPITOLIO.latitude, longitude: CAPITOLIO.longitude + km / 102.4 }, box: square(16) });

  it('the nearest first, up to the number asked for', () => {
    const [a, b, c] = [away(0.2), away(0.4), away(0.6)];
    expect(nearestThatFit(pickup, [c, a, b], SIZE, {}, 13.5, 2)).toEqual([a, b]);
  });

  it('never one that takes the map further out than the limit, nor the ones behind it', () => {
    const chosen = nearestThatFit(pickup, [away(0.5), away(6), away(9)], SIZE, {}, 13.5, 4);
    expect(chosen).toHaveLength(1);
    expect(frameItems([pickup, ...chosen], SIZE, {}, 15)!.zoom).toBeGreaterThanOrEqual(13.5);
  });

  it('a position that is not one is left out', () => {
    expect(nearestThatFit(pickup, [{ point: { latitude: Number.NaN, longitude: 0 }, box: square(16) }], SIZE, {}, 13.5, 4)).toEqual([]);
  });
});
