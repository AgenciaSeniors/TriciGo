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
