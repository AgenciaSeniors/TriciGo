// @vitest-environment jsdom
// TG-8 cycle 2 (TG8-01..04): one rule places the logo and the "i" inside the free strip of
// a map, between what covers its top and what covers its bottom. Numbers in points, the
// map's own coordinates. `top` is the height covered from the map's top edge, `bottom` the
// height covered from its bottom edge; placeMapOrnaments returns the ornaments' `bottom`.
import { describe, expect, it } from 'vitest';
import {
  MAP_ORNAMENT_HEIGHT,
  MAP_ORNAMENT_MARGIN,
  MAP_ORNAMENT_STRIP,
  mapboxOrnaments,
  placeMapOrnaments,
  createMapboxWebMap,
  setWebMapOrnamentsInset,
  homeMapCovers,
  sheetMaxForFreeStrip,
} from '../mapOrnaments';

const H = MAP_ORNAMENT_HEIGHT;
const M = MAP_ORNAMENT_MARGIN;

describe('placeMapOrnaments', () => {
  it('needs one ornament row and a margin on each side', () => {
    expect(MAP_ORNAMENT_STRIP).toBe(H + 2 * M);
    expect(MAP_ORNAMENT_STRIP).toBe(44);
  });

  it.each([
    // [what, mapHeight, top, bottom, expected bottom of the ornaments]
    ['nothing covers the map', 800, 0, 0, M],
    ['a sheet covers the bottom', 800, 0, 300, 300 + M],
    ['a header covers the top, the sheet the bottom, room left', 800, 90, 300, 300 + M],
    ['exactly 44 pt free', 800, 100, 656, 656 + M],
    ['the map is not measured: only the bottom cover counts', Number.NaN, 120, 300, 300 + M],
    ['the map is not measured and nothing is known', Number.NaN, Number.NaN, Number.NaN, M],
  ])('%s', (_what, mapHeight, top, bottom, expected) => {
    expect(placeMapOrnaments({ mapHeight, top, bottom })).toBe(expected);
  });

  it.each([
    // Less than 44 pt free: just under the top cover, never off the map.
    ['30 pt free', 640, 90, 520, 640 - 90 - M - H],
    ['the covers meet', 640, 300, 340, 640 - 300 - M - H],
    ['the covers overlap', 640, 400, 400, 640 - 400 - M - H],
    ['a bottom cover taller than the map', 640, 0, 900, 640 - M - H],
    ['a top cover taller than the map', 640, 900, 0, 0],
    ['both covers taller than the map', 640, 700, 700, 0],
    ['a negative top', 640, -30, 620, 640 - M - H],
  ])('%s', (_what, mapHeight, top, bottom, expected) => {
    const got = placeMapOrnaments({ mapHeight, top, bottom });
    expect(got).toBe(expected);
    expect(got).toBeGreaterThanOrEqual(0);
    expect(got + H).toBeLessThanOrEqual(mapHeight);
  });

  it('a map shorter than one row puts them at its bottom edge', () => {
    expect(placeMapOrnaments({ mapHeight: 20, top: 0, bottom: 0 })).toBe(0);
  });

  it('NaN covers count as nothing', () => {
    expect(placeMapOrnaments({ mapHeight: 640, top: Number.NaN, bottom: Number.NaN })).toBe(M);
  });

  it('with room, the strip stays clear of both covers', () => {
    for (let top = 0; top <= 400; top += 37) {
      for (let bottom = 0; bottom <= 400; bottom += 41) {
        const mapHeight = 800;
        const b = placeMapOrnaments({ mapHeight, top, bottom });
        if (mapHeight - top - bottom >= MAP_ORNAMENT_STRIP) {
          expect(b).toBeGreaterThanOrEqual(bottom + M);
          expect(mapHeight - (b + H)).toBeGreaterThanOrEqual(top + M);
        }
      }
    }
  });

  it('mapboxOrnaments takes its position from it', () => {
    const o = mapboxOrnaments({ mapHeight: 640, top: 90, bottom: 520 });
    expect(o.logoPosition.bottom).toBe(640 - 90 - M - H);
    expect(o.attributionPosition.bottom).toBe(o.logoPosition.bottom);
    // A bare number is the bottom cover, as before.
    expect(mapboxOrnaments(300).logoPosition.bottom).toBe(300 + M);
  });
});

describe('web corners (TG8-05, TG8-07)', () => {
  it('createMapboxWebMap lays the logo and the "i" side by side in its corner', () => {
    document.body.innerHTML = '<div id="m"><div class="mapboxgl-ctrl-top-left"></div></div>';
    const container = document.getElementById('m')!;
    class AttributionControl { constructor(public options: { compact: boolean }) {} }
    class Map {
      constructor(public options: Record<string, unknown>) {}
      addControl() { return this; }
      getContainer() { return container; }
    }
    createMapboxWebMap({ Map, AttributionControl }, {}, 'top-left');
    const corner = container.querySelector('.mapboxgl-ctrl-top-left') as HTMLElement;
    expect(corner.style.display).toBe('flex');
    expect(corner.style.flexDirection).toBe('row');
  });

  it('setWebMapOrnamentsInset places the corner with the same rule as native maps', () => {
    document.body.innerHTML = '<div id="m"><div class="mapboxgl-ctrl-bottom-left"></div></div>';
    const container = document.getElementById('m')!;
    const map = { getContainer: () => container };
    const corner = () => (container.querySelector('.mapboxgl-ctrl-bottom-left') as HTMLElement).style.bottom;
    // The 736 px map of TG8-07, a 626 px panel and an 82 px header: 28 px free.
    setWebMapOrnamentsInset(map, 'bottom-left', { mapHeight: 736, top: 82, bottom: 626 });
    const b = Number.parseFloat(corner());
    expect(b).toBeGreaterThanOrEqual(0);
    expect(736 - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(82);
    // With room, the cover itself (the control keeps its own margin).
    setWebMapOrnamentsInset(map, 'bottom-left', { mapHeight: 736, top: 82, bottom: 300 });
    expect(corner()).toBe('300px');
  });
});

describe('the driver home (TG8-01, TG8-02, TG8-07)', () => {
  it('native: the map is the window, the sheet top comes from the sheet itself', () => {
    // 800 pt window, a 736 pt tab screen, the sheet's real top at 110.4 (a dynamic detent).
    expect(homeMapCovers({ web: false, windowHeight: 800, screenHeight: 736, mapBoxHeight: 736, sheet: { top: 110.4 }, top: 82 }))
      .toEqual({ mapHeight: 800, top: 82, bottom: 800 - 110.4 });
  });

  it('native: a panel height counts under the tab bar too', () => {
    expect(homeMapCovers({ web: false, windowHeight: 800, screenHeight: 736, mapBoxHeight: 736, sheet: { px: 300 }, top: 0 }))
      .toEqual({ mapHeight: 800, top: 0, bottom: 64 + 300 });
  });

  it('web: the map is the box it fills, and the panel is its bottom', () => {
    expect(homeMapCovers({ web: true, windowHeight: 800, screenHeight: 736, mapBoxHeight: 736, sheet: { px: 625.6 }, top: 82 }))
      .toEqual({ mapHeight: 736, top: 82, bottom: 625.6 });
  });

  it('nothing measured yet: only what is known', () => {
    expect(homeMapCovers({ web: false, windowHeight: 800, screenHeight: null, mapBoxHeight: null, sheet: { top: 400 }, top: null }))
      .toEqual({ mapHeight: 800, top: 0, bottom: 400 });
  });

  it('sheetMaxForFreeStrip keeps 44 pt between the top cover and the sheet', () => {
    expect(sheetMaxForFreeStrip({ containerHeight: 576, top: 82, wanted: 0.85 * 576 })).toBe(576 - 82 - 44);
    expect(sheetMaxForFreeStrip({ containerHeight: 900, top: 82, wanted: 300 })).toBe(300);
    expect(sheetMaxForFreeStrip({ containerHeight: Number.NaN, top: 82, wanted: 300 })).toBe(300);
    expect(sheetMaxForFreeStrip({ containerHeight: 100, top: 82, wanted: 300 })).toBe(0);
  });
});
