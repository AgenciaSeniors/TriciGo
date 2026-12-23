// What the camera of a ride shows: the part of the map nothing covers (TG-8).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundsOf, coveredInsets, framePadding, MIN_VIEW_PX, PAGE_COVERS, standsOnTop } from '../camera';

/** An element at a place of the screen: jsdom has no layout. */
function put(html: string, top: number, height: number, left = 0, width = 390): HTMLElement {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  const el = holder.firstElementChild as HTMLElement;
  document.body.appendChild(el);
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(
    { top, height, bottom: top + height, left, width, right: left + width, x: left, y: top, toJSON: () => ({}) },
  );
  return el;
}

function phone() {
  vi.stubGlobal('innerHeight', 780);
  put('<header class="header-glass"></header>', 0, 69);
  return put('<div class="map-frame"></div>', 0, 780);
}
/** The sheet of the ride, at rest: 45 % of the screen. */
const SHEET_TOP = 429;
const sheet = (top = SHEET_TOP) => put('<div class="track-panel"></div>', top, 780 - top);

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the part of the map that is covered', () => {
  it('on a phone, the header and the sheet', () => {
    const map = phone();
    sheet();
    expect(coveredInsets(map)).toEqual({ top: 69, bottom: 780 - SHEET_TOP });
  });

  it('and what the page writes over the map, which floats over the sheet', () => {
    const map = phone();
    sheet();
    put('<div class="track-trip-progress" data-covers-map></div>', SHEET_TOP - 16 - 56, 56, 16, 358);
    expect(coveredInsets(map)).toEqual({ top: 69, bottom: 780 - SHEET_TOP + 16 + 56 });
    // What places those bars only counts the page itself, or they would climb over themselves.
    expect(coveredInsets(map, PAGE_COVERS)).toEqual({ top: 69, bottom: 780 - SHEET_TOP });
  });

  it('a notice under the header counts at the top', () => {
    const map = phone();
    sheet();
    put('<div data-covers-map></div>', 81, 30);
    expect(coveredInsets(map)).toEqual({ top: 111, bottom: 780 - SHEET_TOP });
  });

  it('with the sheet almost all the way up, nothing is left', () => {
    const map = phone();
    sheet(78);
    const { top, bottom } = coveredInsets(map);
    expect(780 - top - bottom).toBeLessThan(MIN_VIEW_PX);
    expect(framePadding({ width: 390, height: 780 }, { top, bottom })).toBeNull();
  });

  it('on a desktop the panel is beside the map and covers none of it', () => {
    vi.stubGlobal('innerHeight', 768);
    put('<header class="header-glass"></header>', 0, 69, 0, 1366);
    const map = put('<div class="map-frame"></div>', 69, 699, 0, 926);
    put('<div class="track-panel"></div>', 69, 699, 926, 440);
    expect(coveredInsets(map)).toEqual({ top: 0, bottom: 0 });
  });

  it('an element that is not drawn covers nothing', () => {
    const map = phone();
    put('<div class="track-panel"></div>', 700, 0);
    expect(coveredInsets(map)).toEqual({ top: 69, bottom: 0 });
  });
});

describe('the room around the pins', () => {
  it('is inside the free part, with more above when a drop pin stands there', () => {
    const size = { width: 390, height: 780 };
    const covered = { top: 69, bottom: 351 };
    expect(framePadding(size, covered)).toEqual({ top: 129, bottom: 375, left: 40, right: 40 });
    expect(framePadding(size, covered, false)).toEqual({ top: 103, bottom: 375, left: 40, right: 40 });
  });

  it('leaves more than half of a short strip to the trip', () => {
    // 320 × 568 with the bar of the trip: 100 px between the header and the bar.
    for (const pinOnTop of [true, false]) {
      const padding = framePadding({ width: 320, height: 568 }, { top: 69, bottom: 399 }, pinOnTop)!;
      expect(568 - padding.top - padding.bottom).toBeGreaterThanOrEqual(54);
    }
  });

  it('gives way in a short strip before the pins do', () => {
    const padding = framePadding({ width: 390, height: 780 }, { top: 69, bottom: 600 })!;
    const free = 780 - padding.top - padding.bottom;
    expect(free).toBeGreaterThan(40);
    expect(padding.top - 69).toBeLessThan(60);
  });

  it('there is none in a box without a size', () => {
    expect(framePadding({ width: 0, height: 0 }, { top: 0, bottom: 0 })).toBeNull();
  });
});

it('the box of some points goes from the southwest to the northeast', () => {
  expect(boundsOf([])).toBeNull();
  expect(boundsOf([
    { latitude: 23.14, longitude: -82.36 }, { latitude: 23.12, longitude: -82.35 }, { latitude: 23.13, longitude: -82.4 },
  ])).toEqual([[-82.4, 23.12], [-82.35, 23.14]]);
});

it('a drop pin needs room above only when it is near the top of the trip', () => {
  const south = { latitude: 23.12, longitude: -82.36 };
  const north = { latitude: 23.14, longitude: -82.38 };
  expect(standsOnTop(north, [south, north])).toBe(true);
  expect(standsOnTop(south, [south, north])).toBe(false);
  expect(standsOnTop(south, [south])).toBe(true);
  expect(standsOnTop(undefined, [south, north])).toBe(false);
});
