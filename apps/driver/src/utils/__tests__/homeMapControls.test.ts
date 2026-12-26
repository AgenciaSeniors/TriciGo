// TG-110 m3 round 2 B4: the map's right column fits above the sheet's lowest snap.
import { describe, expect, it } from 'vitest';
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
  // A phone of 800 whose tab bar takes 100: the map goes on under the bar, and the home ends where it starts.
  const phone = { windowH: 800, containerH: 700, recenterBottom: 380, ceiling: 84 };
  /** Where it is drawn, from the top of the window. */
  const drawn = (args: Parameters<typeof homeAssistantBottom>[0]) => {
    const bottom = homeAssistantBottom(args);
    return bottom === null ? null : { top: args.containerH - bottom - HOME_ASSISTANT_H, end: args.containerH - bottom };
  };
  it('leaves the row of the logo and the "i" of the map free, at the height of the recenter button', () => {
    expect(drawn({ ...phone, recenterSide: 'right' })!.end).toBe(800 - 380 - 24 - 8);
  });
  it('goes over the recenter button when that one moved to its side', () => {
    expect(drawn({ ...phone, recenterSide: 'left' })!.end).toBe(800 - 380 - 44 - 8);
  });
  it('is not drawn where it would touch what is above: the header, or the banner of the zones with demand', () => {
    const at = (ceiling: number) => drawn({ windowH: 640, containerH: 576, recenterBottom: 412, recenterSide: 'right', ceiling });
    expect(at(136)).toEqual({ top: 144, end: 196 });
    expect(at(137)).toBeNull();
  });
  it('before the window is known it is where it would be with room', () => {
    expect(homeAssistantBottom({ windowH: 0, containerH: 0, recenterBottom: 80, recenterSide: 'right', ceiling: 60 })).toBe(112);
  });
  it('on any window and with the sheet at any height, it is over nothing', () => {
    let seen = 0;
    for (let windowH = 480; windowH <= 960; windowH += 40) {
      for (const [safeTop, safeBottom] of [[0, 0], [24, 48], [59, 34]] as const) {
        const containerH = windowH - homeTabBarHeight(safeBottom);
        const topInset = safeTop + 60;
        for (let sheetH = 150; sheetH <= containerH - topInset; sheetH += 15) {
          for (const columnBottom of [0, safeTop + 168 + 44]) {
            for (const ceiling of [topInset, safeTop + 64 + 56]) {
              const { recenterBottom, recenterSide } = homeMapInsets({ windowH, containerH, topInset, sheetH, columnBottom });
              const pill = drawn({ windowH, containerH, recenterBottom, recenterSide, ceiling });
              if (!pill) continue;
              seen += 1;
              expect(pill.top).toBeGreaterThanOrEqual(ceiling + 8);
              expect(pill.end + 8).toBeLessThanOrEqual(windowH - recenterBottom - (recenterSide === 'left' ? 44 : 24));
              expect(pill.end).toBeLessThan(containerH - sheetH);
            }
          }
        }
      }
    }
    expect(seen).toBeGreaterThan(500);
  });
});
