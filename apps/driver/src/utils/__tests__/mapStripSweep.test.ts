// TG-8 sweep (cycle c2, round 2): on every driver map the covers come from the real
// functions the screens use, over window heights 480–932, text scales 1, 1.3 and 2 and
// safe areas 0/0, 24/0 and 59/34. The ornaments must sit inside the map, below the top
// cover and above the bottom cover in every row.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, homeMapCovers, placeMapOrnaments } from '@tricigo/utils';
import { SHEET_USABLE_ROW, WEB_SHEET_HANDLE_H, tripSheetMapTopInset, tripSheetSnapPoints, tripSheetTopInset, STEP_FOOTER_H, webTripSheetMax } from '../tripSheet';
import {
  HOME_SHEET_MIN_MAP_H, homeFooterHeight, homeSheetMustShow, homeSheetSnapPoints, homeSummaryHeight, homeSummaryVariant, homeTabBarHeight,
} from '../homeSheet';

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

// The home's sheet (TG-110) leaves 160 pt of map under the header, unless the day's numbers and the
// action need them. The logo and the "i" go in those, also under the high-demand notice.
describe('driver home sheet: every height leaves room for the logo, or holds only what is never cut', () => {
  const states = [
    { state: 'offline', isOnline: false, isOnBreak: false },
    { state: 'online', isOnline: true, isOnBreak: false },
    { state: 'on a break', isOnline: true, isOnBreak: true },
  ];
  const homeRows = [360, ...HEIGHTS].flatMap((h) => SCALES.flatMap((scale) => SAFE.flatMap(([top, bottom]) =>
    [150, 430].flatMap((peek) => states.map((s) => ({ h, scale, top, bottom, peek, ...s }))))));
  it.each(homeRows)('$state, $h pt, text ×$scale, safe $top/$bottom, $peek pt to show', ({ h, scale, top, bottom, peek, isOnline, isOnBreak }) => {
    const containerH = h - homeTabBarHeight(bottom);
    const topInset = top + 60;
    const shift = { isOnline, isOnBreak, reachable: true };
    const variant = homeSummaryVariant({ containerH, topInset, ...shift, withLastRide: true });
    const footerH = homeFooterHeight({ ...shift, compact: variant === 'compact' }) * scale;
    const mustShowH = homeSheetMustShow({ summaryH: homeSummaryHeight(variant, true) * scale, footerH });
    const points = homeSheetSnapPoints({ containerH, topInset, peekH: peek * scale, footerH, mustShowH });
    // The header grows with the text (44 pt buttons, a text pill), the high-demand notice under it.
    const header = top + 8 + Math.round(44 * scale) + 8;
    const notice = header + Math.round(40 * scale);
    for (const sheetH of points) {
      const covers = homeMapCovers({ windowHeight: h, screenHeight: containerH, sheet: { px: sheetH }, top: notice });
      if (containerH - topInset - mustShowH >= HOME_SHEET_MIN_MAP_H) clear(covers.mapHeight, covers.top, covers.bottom);
      else expect(sheetH).toBeLessThanOrEqual(mustShowH + 1);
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
    const max = webTripSheetMax({ screenHeight: mapH, top: header, fixed });
    if (max === undefined) {
      // Master's 85 %: nothing fits under the cap. Only in short windows or large text.
      expect(mapH - header - 44 < fixed + SHEET_USABLE_ROW).toBe(true);
      return;
    }
    expect(max).toBeGreaterThanOrEqual(fixed + SHEET_USABLE_ROW);
    clear(mapH, header, max);
  });
});
