// TG-110 m3 round 2 B4: the map's right column fits above the sheet's lowest snap.
import { describe, expect, it } from 'vitest';
import { HOME_MAP_CONTROL_TOPS, homeMapControlsLayout, homeTabBarHeight } from '@/utils/homeSheet';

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
