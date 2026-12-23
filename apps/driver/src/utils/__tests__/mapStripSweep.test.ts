// TG-8 sweep (cycle c2, round 2): on every driver map the covers come from the real
// functions the screens use, over window heights 480–932, text scales 1, 1.3 and 2 and
// safe areas 0/0, 24/0 and 59/34. The ornaments must sit inside the map, below the top
// cover and above the bottom cover in every row.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, homeMapCovers, placeMapOrnaments, sheetMaxForFreeStrip } from '@tricigo/utils';
import { SHEET_USABLE_ROW, WEB_SHEET_HANDLE_H, tripSheetMapTopInset, tripSheetSnapPoints, tripSheetTopInset, STEP_FOOTER_H, webTripSheetMax } from '../tripSheet';
import { homeSheetStops } from '../homeSheetStops';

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

// TG8-C3-05 (cross-review tg8-map-attribution-c3): every stop of the home sheet, online and
// offline, through the same cap; where the cap would sink under the resting stop the
// ladder is master's. 360 pt (a split window) included; 64 pt tab bar under the screen.
describe('driver home sheet: every stop keeps the strip, or the ladder is master’s', () => {
  const ladders = [
    { name: 'online', stops: ['18%', '45%', '85%'], initial: 1 },
    { name: 'offline', stops: ['45%', '65%', '85%'], initial: 0 },
  ];
  const homeRows = [360, ...HEIGHTS].flatMap((h) => SCALES.flatMap((scale) => SAFE.flatMap(([top]) =>
    ladders.map((l) => ({ h, scale, top, ladder: l.name, stops: l.stops, initial: l.initial })))));
  it.each(homeRows)('$ladder, $h pt, text ×$scale, safe top $top', ({ h, scale, top, stops, initial }) => {
    const container = h - 64;
    const header = top + 8 + Math.round(44 * scale) + 8;
    for (const cover of [header, header + Math.round(40 * scale)]) {
      const cap = sheetMaxForFreeStrip({ containerHeight: container, top: cover, wanted: container * 0.85 });
      const fit = homeSheetStops(stops, initial, container, cap);
      const px = fit.stops.map((p) => (typeof p === 'number' ? p : (container * parseFloat(p)) / 100));
      expect(new Set(px).size).toBe(px.length);
      expect(fit.initialIndex).toBeGreaterThanOrEqual(0);
      // The resting height is master's in both cases.
      expect(px[fit.initialIndex]).toBeCloseTo((container * parseFloat(stops[initial]!)) / 100, 1);
      if (fit.capped) {
        for (const p of px) clear(container, cover, p);
      } else {
        expect(fit.stops).toEqual(stops);
      }
    }
  });
});

// TG8-C3-06/07: the trip panel and its summary on Expo-web, through the real webTripSheetMax:
// a cap that keeps the strip while the handle, the pinned action and a row fit, else master's 85 %.
describe('driver trip panels on the web: room first, then the strip, else master', () => {
  const webRows = [360, ...HEIGHTS].flatMap((h) => SCALES.flatMap((scale) => [0, 64].flatMap((tabs) =>
    ['trip', 'summary'].map((state) => ({ h, scale, tabs, state })))));
  it.each(webRows)('$state, $h px, text ×$scale, tab bar $tabs', ({ h, scale, tabs, state }) => {
    const mapH = h - (state === 'summary' ? tabs : 0);
    const header = Math.max(tripSheetTopInset(0), 8 + Math.round(44 * scale));
    const fixed = WEB_SHEET_HANDLE_H + (state === 'trip' ? Math.round(STEP_FOOTER_H * scale) : 0);
    const max = webTripSheetMax({ mapHeight: mapH, top: header, fixed });
    if (max === undefined) {
      // Master's 85 %: nothing fits under the cap. Only in short windows or large text.
      expect(mapH - header - 44 < fixed + SHEET_USABLE_ROW).toBe(true);
      return;
    }
    expect(max).toBeGreaterThanOrEqual(fixed + SHEET_USABLE_ROW);
    // RideMapView's web cover: the panel plus 12 for "Recentrar", less the margin.
    clear(mapH, header, max + 4);
  });
});
