// TG-110 m3 round 2 B4: the map's right column fits above the sheet's lowest snap.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, placeMapOrnaments } from '@tricigo/utils';
import { HOME_ASSISTANT_H, HOME_MAP_CONTROL_TOPS, homeAssistantBottom, homeMapControlsLayout, homeMapInsets, homeTabBarHeight } from '@/utils/homeSheet';

const all = { popular: true, simple: true, suggest: true, preview: false };

describe('homeMapControlsLayout', () => {
  it('unknown sheet top (0): every shown button at its usual place', () => {
    const { tops } = homeMapControlsLayout({ safeTop: 24, sheetTop: 0, shown: all });
    expect(tops).toEqual({ popular: 24 + 64, simple: 24 + 116, suggest: 24 + 168 });
  });

  it('room for all: unchanged, even with a hole (no popular zones)', () => {
    const { tops, bottom } = homeMapControlsLayout({ safeTop: 47, sheetTop: 500, shown: { ...all, popular: false } });
    expect(tops).toEqual({ simple: 47 + HOME_MAP_CONTROL_TOPS.simple, suggest: 47 + HOME_MAP_CONTROL_TOPS.suggest });
    expect(bottom).toBe(47 + 168 + 44);
  });

  it('too little room: the least important hide, the rest move up, none ends within 8 pt of the sheet', () => {
    for (const sheetTop of [244, 220, 196, 150, 100]) {
      const { tops, bottom } = homeMapControlsLayout({ safeTop: 24, sheetTop, shown: { ...all, popular: false, preview: true } });
      const keys = Object.keys(tops);
      expect(['simple', 'suggest', 'preview'].slice(0, keys.length)).toEqual(keys);
      for (const t of Object.values(tops)) expect(t! + 44).toBeLessThanOrEqual(sheetTop - 8);
      if (keys.length === 0) expect(bottom).toBe(0);
    }
  });

  it('the tab bar is 64 pt plus the bottom safe area', () => {
    expect(homeTabBarHeight(0)).toBe(64);
    expect(homeTabBarHeight(34)).toBe(98);
  });
});

describe('homeAssistantBottom: the button of the assistant, on the left edge (TG-38)', () => {
  type Args = Parameters<typeof homeAssistantBottom>[0];
  // A phone of 800 whose tab bar takes 100: the map goes on under the bar, and the home ends where it starts.
  const phone = { covers: { mapHeight: 800, top: 84, bottom: 364 }, containerH: 700, recenterBottom: 380 };
  /** Where it is drawn, from the top of the window. */
  const drawn = (args: Args) => {
    const bottom = homeAssistantBottom(args);
    return bottom === null ? null : { top: args.containerH - bottom - HOME_ASSISTANT_H, end: args.containerH - bottom };
  };
  /** Where the map puts its logo and its "i" (TG-8). */
  const logo = ({ covers }: Args) => ({ top: covers.mapHeight - placeMapOrnaments(covers) - MAP_ORNAMENT_HEIGHT, end: covers.mapHeight - placeMapOrnaments(covers) });

  it('goes over the logo and the "i" of the map', () => {
    expect(drawn({ ...phone, recenterSide: 'right' })!.end).toBe(800 - 364 - 8 - 28 - 8);
  });
  it('goes over the recenter button when that one moved beside them', () => {
    expect(drawn({ ...phone, recenterSide: 'left' })!.end).toBe(800 - 380 - 44 - 8);
  });
  it('is not drawn where it would touch what covers the top: the header, or the notice of high demand', () => {
    const at = (top: number) => drawn({ covers: { mapHeight: 640, top, bottom: 396 }, containerH: 576, recenterBottom: 412, recenterSide: 'right' });
    expect(at(140)).toEqual({ top: 148, end: 200 });
    expect(at(141)).toBeNull();
  });
  it('before the window is known it is where it would be with room', () => {
    expect(homeAssistantBottom({ covers: { mapHeight: 0, top: 60, bottom: 64 }, containerH: 0, recenterBottom: 80, recenterSide: 'right' })).toBe(64 + 8 + 28 + 8);
  });
  it('on any window, and wherever the sheet is while it moves, it is over nothing', () => {
    let seen = 0;
    let gone = 0;
    for (let windowH = 480; windowH <= 960; windowH += 40) {
      for (const [safeTop, safeBottom] of [[0, 0], [24, 48], [59, 34]] as const) {
        const containerH = windowH - homeTabBarHeight(safeBottom);
        const topInset = safeTop + 60;
        for (const sheetH of [150, 240, 330]) {
          for (const columnBottom of [0, safeTop + 168 + 44]) {
            // The recenter button stays where the sheet last rested; the logo goes with it.
            const { recenterBottom, recenterSide } = homeMapInsets({ windowH, containerH, topInset, sheetH, columnBottom });
            for (const top of [topInset, safeTop + 64 + 56, topInset + 40]) {
              for (let sheetTop = top; sheetTop <= containerH; sheetTop += 9) {
                const args: Args = { covers: { mapHeight: windowH, top, bottom: windowH - sheetTop }, containerH, recenterBottom, recenterSide };
                const pill = drawn(args);
                if (!pill) { gone += 1; continue; }
                seen += 1;
                expect(pill.top).toBeGreaterThanOrEqual(top + 8);
                expect(pill.end + 8).toBeLessThanOrEqual(logo(args).top);
                if (recenterSide === 'left') expect(pill.end + 8).toBeLessThanOrEqual(windowH - recenterBottom - 44);
                expect(pill.end).toBeLessThan(sheetTop);
              }
            }
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(5000);
    expect(gone).toBeGreaterThan(1000);
  });
});
