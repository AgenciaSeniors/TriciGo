import { describe, expect, it } from 'vitest';
import {
  HOME_SHEET_HANDLE_H,
  homeMapInsets,
  homeSheetHeightAt,
  homeSheetSnapPoints,
} from '../homeSheet';
import { reliableRideNet } from '../lastRideEarning';

// A 360x800 phone: status bar 24, header 60, tab bar 64 + 0 inset.
const sizes = { containerH: 736, topInset: 84 };

describe('home sheet heights (TG-110 point 1)', () => {
  it('opens at the height of what it must show, not at a fixed percentage', () => {
    const [lowest] = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(lowest).toBe(HOME_SHEET_HANDLE_H + 150 + 76);
    const [taller] = homeSheetSnapPoints({ ...sizes, peekH: 230, footerH: 76 });
    expect(taller).toBe(HOME_SHEET_HANDLE_H + 230 + 76);
  });

  it('never goes over the room below the header', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 2000, footerH: 76 });
    const room = sizes.containerH - sizes.topInset;
    for (const p of points) expect(p).toBeLessThanOrEqual(room);
  });

  it('can still be pulled up for the rest', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(points).toHaveLength(2);
    expect(points[1]).toBeGreaterThan(points[0]!);
  });

  it('before it is measured, it opens at 45 % of the room below the header', () => {
    const [lowest] = homeSheetSnapPoints({ ...sizes, peekH: 0, footerH: 0 });
    expect(lowest).toBe(Math.round((sizes.containerH - sizes.topInset) * 0.45));
  });

  it('the height at an index is the snap point', () => {
    const points = homeSheetSnapPoints({ ...sizes, peekH: 150, footerH: 76 });
    expect(homeSheetHeightAt(points, 0)).toBe(points[0]);
    expect(homeSheetHeightAt(points, 1)).toBe(points[1]);
    expect(homeSheetHeightAt(points, -1)).toBe(0);
  });

  it('the camera and the recenter button clear the sheet and the map under the tab bar', () => {
    // The map is window-tall (800); the screen above the tab bar is 736.
    const insets = homeMapInsets({ windowH: 800, containerH: 736, topInset: 84, sheetH: 250 });
    expect(insets.paddingBottom).toBe(250 + 64);
    expect(insets.recenterBottom).toBe(250 + 64 + 16);
    expect(insets.paddingTop).toBe(84);
  });
});

describe('the last ride on the home (TG-110 point 2)', () => {
  const paid = { status: 'completed', final_fare_cup: 2600, commission_amount: 390, tip_amount: 0 };
  it('is the fare less the commission the server charged, plus the tip', () => {
    expect(reliableRideNet(paid)).toBe(2210);
    expect(reliableRideNet({ ...paid, tip_amount: 100 })).toBe(2310);
  });
  it('is nothing without the charged fare or the commission snapshot', () => {
    expect(reliableRideNet({ ...paid, final_fare_cup: null })).toBeNull();
    expect(reliableRideNet({ ...paid, commission_amount: null })).toBeNull();
    expect(reliableRideNet({ ...paid, commission_amount: undefined })).toBeNull();
  });
  it('is nothing for a ride that was not charged', () => {
    expect(reliableRideNet({ ...paid, status: 'canceled' })).toBeNull();
    expect(reliableRideNet(null)).toBeNull();
  });
});

// ============================================================
// TG-110 m2 B5: the auto-navigation countdown in the pinned footer never takes the room the day's
// numbers need. The full banner when it fits with the summary under the map reserve, a compact
// one-row countdown when only that fits, and no auto-navigation at all when neither does.
// Heights are the online sheet's real ones: summary card ~96, the Pausar/Desconectar row 48,
// the full banner ~96 and the compact row ~52; ×1.3 for enlarged text.
// ============================================================
import { HOME_SHEET_MIN_MAP_H, homeAutoNavLayout } from '../homeSheet';

describe('the auto-navigation countdown in the footer (m2 B5)', () => {
  const normal = { summaryH: 96, actionH: 48, fullH: 96, compactH: 52 };
  const large = { summaryH: 125, actionH: 62, fullH: 125, compactH: 68 };
  // Window heights with a 64 pt tab bar and a 24 pt status bar (topInset = 24 + 60).
  const at = (windowH: number) => ({ containerH: windowH - 64, topInset: 84 });

  it('320×480: neither fits with the summary above the map reserve, so it is suspended', () => {
    expect(homeAutoNavLayout({ ...at(480), ...normal })).toBe('suspended');
    expect(homeAutoNavLayout({ ...at(480), ...large })).toBe('suspended');
  });

  it('a medium screen gets the compact row; a tall one the full banner', () => {
    expect(homeAutoNavLayout({ ...at(560), ...normal })).toBe('compact');
    expect(homeAutoNavLayout({ ...at(640), ...normal })).toBe('full');
    expect(homeAutoNavLayout({ ...at(800), ...normal })).toBe('full');
    expect(homeAutoNavLayout({ ...at(640), ...large })).toBe('compact');
  });

  it('whatever it picks, the summary, the action and the countdown fit above the map reserve', () => {
    for (const windowH of [480, 520, 560, 600, 640, 720, 800]) {
      for (const h of [normal, large]) {
        const { containerH, topInset } = at(windowH);
        const layout = homeAutoNavLayout({ containerH, topInset, ...h });
        if (layout === 'suspended') continue;
        const countdown = layout === 'full' ? h.fullH : h.compactH;
        const used = HOME_SHEET_HANDLE_H + 4 + h.summaryH + h.actionH + 16 + countdown;
        expect(containerH - topInset - used, `${windowH} ${layout}`).toBeGreaterThanOrEqual(HOME_SHEET_MIN_MAP_H);
      }
    }
  });

  it('unmeasured heights use estimates (a 480 pt screen still suspends)', () => {
    expect(homeAutoNavLayout({ ...at(480), summaryH: 0, actionH: 0, fullH: 0, compactH: 0 })).toBe('suspended');
    expect(homeAutoNavLayout({ ...at(800), summaryH: 0, actionH: 0, fullH: 0, compactH: 0 })).toBe('full');
  });
});
