// @vitest-environment jsdom
// TG-8 delivery 2: where the logo and the "i" may sit, checked against the cases the
// cross-review measured (tg8-map-attribution, round 1). Every number is in points
// (native) or CSS pixels (web), measured from the map's bottom unless said otherwise.
import { describe, expect, it, vi } from 'vitest';
import {
  MAP_ORNAMENT_HEIGHT,
  MAP_ORNAMENT_MARGIN,
  aboveMapOrnaments,
  coverFromTops,
  createMapboxWebMap,
  homeMapOrnamentsCover,
  mapOrnamentsStrip,
  mapboxOrnaments,
  setWebMapOrnamentsInset,
  snapPointPx,
  stripsOverlap,
} from '../mapOrnaments';

describe('coverFromTops: what covers the map, from the top edges of what is drawn over it', () => {
  it('is the map below the highest top edge', () => {
    // 568 pt map, a 284 pt sheet (top at 284): 284 covered.
    expect(coverFromTops(568, [284])).toBe(284);
    // The highest edge wins: a 26 pt label 8 pt above that sheet.
    expect(coverFromTops(568, [284, 250])).toBe(318);
  });

  it('ignores what is not drawn (null, undefined, false) and what is off the map', () => {
    expect(coverFromTops(800, [null, undefined, false])).toBe(0);
    expect(coverFromTops(800, [900])).toBe(0);
    expect(coverFromTops(800, [-20])).toBe(800);
  });

  it('is 0 while the map is not measured', () => {
    expect(coverFromTops(null, [300])).toBe(0);
    expect(coverFromTops(Number.NaN, [300])).toBe(0);
  });

  it('follows the sheet when the keyboard lifts it (300 → 510 pt), whatever the camera does', () => {
    // 800 pt screen: the sheet's top moves from 500 to 290.
    expect(coverFromTops(800, [500])).toBe(300);
    expect(coverFromTops(800, [290])).toBe(510);
    const strip = mapOrnamentsStrip(coverFromTops(800, [290]));
    expect(strip.bottom).toBeGreaterThanOrEqual(510);
  });
});

describe('mapOrnamentsStrip: the band the logo and the "i" take', () => {
  it('starts one margin above the cover and is one ornament tall', () => {
    expect(mapOrnamentsStrip(100)).toEqual({ bottom: 108, top: 108 + MAP_ORNAMENT_HEIGHT, left: 8, right: expect.any(Number) });
    const o = mapboxOrnaments(100);
    expect(mapOrnamentsStrip(100).bottom).toBe(o.logoPosition.bottom);
    expect(mapOrnamentsStrip(100).right).toBeGreaterThan(o.attributionPosition.left);
  });

  it('never shares a band with a label it was placed above (132 pt label on a 320 pt screen)', () => {
    // The distance label sits 8 pt above a sheet whose top is at 500 on a 568 map, and is
    // 26 pt tall at normal size, 40 pt with enlarged text. It spans x 94..226: under the "i".
    for (const labelH of [26, 40]) {
      const sheetTop = 500;
      const labelTop = sheetTop - 8 - labelH;
      const cover = coverFromTops(568, [sheetTop, labelTop]);
      const strip = mapOrnamentsStrip(cover);
      const label = { bottom: 568 - (sheetTop - 8), top: 568 - labelTop, left: 94, right: 226 };
      expect(stripsOverlap(strip, label)).toBe(false);
    }
  });
});

describe('aboveMapOrnaments: where a control on the left edge may start', () => {
  it('clears the strip by one margin', () => {
    const strip = mapOrnamentsStrip(331);
    expect(aboveMapOrnaments(331)).toBe(strip.top + MAP_ORNAMENT_MARGIN);
  });
});

describe('snapPointPx: a sheet snap point in points of its container', () => {
  it('reads percentages of the container and passes numbers through', () => {
    expect(snapPointPx('45%', 736)).toBeCloseTo(331.2);
    expect(snapPointPx(300, 736)).toBe(300);
    expect(snapPointPx('oops', 736)).toBe(0);
  });
});

describe('homeMapOrnamentsCover: the driver home map, taller than its container', () => {
  // 800 pt window, 64 pt tab bar: the screen (and the sheet's container) is 736 pt, the map 800 pt.
  it.each([
    ['45%', 736, 0],
    ['65%', 736, 0],
    ['85%', 736, 0],
    ['18%', 736, 0],
    ['45%', 712, 24],
  ])('keeps the strip above the sheet at %s (container %d)', (snap, container) => {
    const map = 800;
    const sheetPx = snapPointPx(snap, container);
    const cover = homeMapOrnamentsCover({ mapHeight: map, containerHeight: container, sheetPx });
    const strip = mapOrnamentsStrip(cover);
    // The sheet's top, measured up from the map's bottom: under the tab bar, then the sheet.
    const sheetTopFromMapBottom = map - container + sheetPx;
    expect(strip.bottom).toBeGreaterThanOrEqual(sheetTopFromMapBottom + MAP_ORNAMENT_MARGIN);
  });

  it('uses the window height while the container is not measured', () => {
    expect(homeMapOrnamentsCover({ mapHeight: 800, containerHeight: null, sheetPx: 0 })).toBe(0);
  });
});

describe('createMapboxWebMap: options and attribution cannot be separated', () => {
  class AttributionControl { constructor(public options: { compact: boolean }) {} }
  function fakeGl() {
    const made: { options: Record<string, unknown>; controls: [unknown, string][] }[] = [];
    class Map {
      controls: [unknown, string][] = [];
      constructor(public options: Record<string, unknown>) { made.push(this); }
      addControl(c: unknown, p?: string) { this.controls.push([c, p ?? ""]); return this; }
    }
    return { gl: { Map, AttributionControl }, made };
  }

  it('builds the map with the default control off and adds the compact one in the logo corner', () => {
    const { gl, made } = fakeGl();
    const map = createMapboxWebMap(gl, { center: [0, 0], zoom: 3 }, 'top-left');
    expect(made).toHaveLength(1);
    expect(map.options).toMatchObject({ center: [0, 0], zoom: 3, attributionControl: false, logoPosition: 'top-left' });
    expect(map.controls).toHaveLength(1);
    expect(map.controls[0]![0]).toBeInstanceOf(AttributionControl);
    expect(map.controls[0]![1]).toBe('top-left');
  });

  it('ignores a caller that tries to turn the attribution off or move the logo', () => {
    const { gl } = fakeGl();
    const map = createMapboxWebMap(gl, { attributionControl: false, logoPosition: 'bottom-right' } as never, 'bottom-left');
    expect(map.options.logoPosition).toBe('bottom-left');
    expect(map.controls).toHaveLength(1);
  });
});

describe('setWebMapOrnamentsInset: lift a web corner above what covers it', () => {
  it('moves the corner container by the cover, from its own edge', () => {
    document.body.innerHTML = '<div id="m"><div class="mapboxgl-ctrl-bottom-left"></div><div class="mapboxgl-ctrl-top-left"></div></div>';
    const container = document.getElementById('m')!;
    const map = { getContainer: () => container };
    setWebMapOrnamentsInset(map, 'bottom-left', 120);
    expect((container.querySelector('.mapboxgl-ctrl-bottom-left') as HTMLElement).style.bottom).toBe('120px');
    setWebMapOrnamentsInset(map, 'top-left', 64);
    expect((container.querySelector('.mapboxgl-ctrl-top-left') as HTMLElement).style.top).toBe('64px');
    setWebMapOrnamentsInset(map, 'bottom-left', Number.NaN);
    expect((container.querySelector('.mapboxgl-ctrl-bottom-left') as HTMLElement).style.bottom).toBe('0px');
  });

  it('does nothing on a map without a container', () => {
    expect(() => setWebMapOrnamentsInset({ getContainer: () => null as never }, 'bottom-left', 10)).not.toThrow();
    vi.restoreAllMocks();
  });
});
