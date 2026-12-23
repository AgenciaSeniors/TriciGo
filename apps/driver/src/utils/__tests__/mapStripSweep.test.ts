// TG-8 sweep (cycle c2, round 2): on every driver map the covers come from the real
// functions the screens use, over window heights 480–932, text scales 1, 1.3 and 2 and
// safe areas 0/0, 24/0 and 59/34. The ornaments must sit inside the map, below the top
// cover and above the bottom cover in every row.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, homeMapCovers, placeMapOrnaments, sheetMaxForFreeStrip } from '@tricigo/utils';
import { tripSheetMapTopInset, tripSheetSnapPoints, tripSheetTopInset, STEP_FOOTER_H } from '../tripSheet';

const HEIGHTS = [480, 568, 640, 720, 800, 932];
const SCALES = [1, 1.3, 2];
const SAFE: Array<[number, number]> = [[0, 0], [24, 0], [59, 34]];
const rows = HEIGHTS.flatMap((h) => SCALES.flatMap((scale) => SAFE.map(([top, bottom]) => ({ h, scale, top, bottom }))));

function clear(mapH: number, top: number, bottom: number) {
  const b = placeMapOrnaments({ mapHeight: mapH, top, bottom });
  const yTop = mapH - b - MAP_ORNAMENT_HEIGHT;
  expect(yTop).toBeGreaterThanOrEqual(top);
  expect(mapH - b).toBeLessThanOrEqual(mapH - bottom);
  expect(yTop).toBeGreaterThanOrEqual(0);
}

describe('driver maps keep the logo strip', () => {
  it.each(rows)('home sheet at its cap: $h pt, text ×$scale, safe $top/$bottom', ({ h, scale, top }) => {
    // The header grows with the text (44 pt buttons, a text pill), the high-demand notice under it.
    const header = top + 8 + Math.round(44 * scale) + 8;
    const notice = header + Math.round(40 * scale);
    for (const cover of [header, notice]) {
      const cap = sheetMaxForFreeStrip({ containerHeight: h, top: cover, wanted: h * 0.85 });
      const covers = homeMapCovers({ web: false, windowHeight: h, screenHeight: h, mapBoxHeight: h, sheet: { top: h - cap }, top: cover });
      clear(covers.mapHeight, covers.top, covers.bottom);
    }
  });

  it.each(rows)('trip sheet at its highest stop: $h pt, text ×$scale, safe $top/$bottom', ({ h, scale, top, bottom }) => {
    const topInset = tripSheetTopInset(top);
    const footer = Math.round(STEP_FOOTER_H * scale) + bottom;
    const below = h - tripSheetMapTopInset({ windowH: h, topInset });
    const highest = Math.max(...tripSheetSnapPoints({ windowH: h, topInset, bottomInset: bottom, footerH: footer })
      .map((p) => (typeof p === 'number' ? p : (below * parseFloat(p)) / 100)));
    // RideMapView's trip cover: the sheet plus the 12 pt "Recentrar" keeps, less the margin (8).
    // The floating header with its text grown (the sheet's stop uses its fixed 60 pt).
    const header = Math.max(topInset, top + 8 + Math.round(44 * scale) + 8);
    clear(h, header, highest + 4);
  });
});
