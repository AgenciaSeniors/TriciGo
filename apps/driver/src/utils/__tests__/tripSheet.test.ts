// TG-96 point 12: the trip sheet stops under the header, and its lowest height still holds the
// handle and the pinned step action.
import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_PANEL_GAP, arrivalPanelMaxHeight, SHEET_HANDLE_H, STEP_ACTION_H, STEP_FOOTER_H, tripMapPadding, tripSheetHeight, tripSheetSnapPoints, tripSheetMapTopInset,
} from '../tripSheet';

describe('tripSheetSnapPoints', () => {
  it('keeps 20 % of the height below the map reserve when it holds the pinned action', () => {
    // 360x800, gesture navigation: status bar 24, header 60, gesture bar 16.
    expect(tripSheetSnapPoints({ windowH: 800, topInset: 84, bottomInset: 16 })).toEqual([124, '38%', '90%']);
  });

  it('with 3-button navigation, the lowest height holds the handle and the pinned action', () => {
    const floor = SHEET_HANDLE_H + STEP_FOOTER_H + 48;
    expect(floor).toBe(144);
    expect(tripSheetSnapPoints({ windowH: 800, topInset: 84, bottomInset: 48 })[0]).toBe(144);
    expect(tripSheetSnapPoints({ windowH: 720, topInset: 84, bottomInset: 48 })[0]).toBe(144);
  });

  it('never goes negative on a window shorter than the header', () => {
    expect(tripSheetSnapPoints({ windowH: 40, topInset: 84, bottomInset: 0 })[0]).toBe(SHEET_HANDLE_H + STEP_FOOTER_H);
  });
});

describe('a footer near the room below the header (TG-160 R2)', () => {
  const sizes = { windowH: 720, topInset: 84, bottomInset: 48 };
  const below = 720 - (84 + 96);
  const heights = (footerH: number) => tripSheetSnapPoints({ ...sizes, footerH })
    .map((_, i) => tripSheetHeight({ ...sizes, footerH }, i));
  it.each([400, 460, 486, 490, 515])('every snap holds the handle and a %i px footer when it fits', (footerH) => {
    for (const h of heights(footerH)) expect(h).toBeGreaterThanOrEqual(24 + footerH);
  });
  it('a footer taller than the room gets all of it at every snap, never more', () => {
    for (const h of heights(600)) expect(h).toBe(below);
  });
});

describe('the arrival wait over the step action (TG-403)', () => {
  // The step action of one line, of two at 200 % text, and a phone with 3-button navigation.
  it.each([
    { windowH: 720, topInset: 84, bottomInset: 0, stepH: STEP_ACTION_H },
    { windowH: 720, topInset: 84, bottomInset: 48, stepH: 130 },
    { windowH: 568, topInset: 80, bottomInset: 0, stepH: 130 },
  ])('at its tallest, the footer still fits in the room below the header: %o', ({ stepH, ...sizes }) => {
    const wait = arrivalPanelMaxHeight(sizes, stepH)!;
    const footerH = STEP_FOOTER_H - STEP_ACTION_H + sizes.bottomInset + wait + ARRIVAL_PANEL_GAP + stepH;
    const below = sizes.windowH - tripSheetMapTopInset(sizes);
    expect(footerH + SHEET_HANDLE_H).toBe(below);
    for (let snap = 0; snap < 3; snap++) expect(tripSheetHeight({ ...sizes, footerH }, snap)).toBe(below);
    // Room for the wait and its two buttons at 100 % (200 dp), and for its first lines on the smallest phone.
    expect(wait).toBeGreaterThanOrEqual(sizes.windowH === 568 ? 180 : 300);
  });

  it('is never negative, and there is no limit until the window has a height', () => {
    expect(arrivalPanelMaxHeight({ windowH: 300, topInset: 84, bottomInset: 48 }, 130)).toBe(0);
    expect(arrivalPanelMaxHeight({ windowH: 0, topInset: 84, bottomInset: 0 }, STEP_ACTION_H)).toBeUndefined();
  });
});

describe('trip map viewport', () => {
  const sizes = { windowH: 800, topInset: 100, bottomInset: 16 };

  it('uses the same heights as the sheet below the map reserve, at each snap point', () => {
    expect(tripSheetHeight(sizes, 0)).toBe(121);
    expect(tripSheetHeight(sizes, 1)).toBe(229.52);
    expect(tripSheetHeight(sizes, 2)).toBe(543.6);
    expect(tripSheetHeight(sizes, -1)).toBe(0);
  });

  it('keeps the driver above the sheet as it expands, with room for the header', () => {
    expect(tripMapPadding(sizes, 140)).toEqual({ paddingTop: 112, paddingRight: 24, paddingBottom: 156, paddingLeft: 24 });
    expect(tripMapPadding(sizes, 266)).toEqual({ paddingTop: 112, paddingRight: 24, paddingBottom: 282, paddingLeft: 24 });
    expect(tripMapPadding(sizes, 630)).toEqual({ paddingTop: 112, paddingRight: 24, paddingBottom: 620, paddingLeft: 24 });
    expect(tripMapPadding(sizes, 350).paddingBottom).toBe(366); // A drag or a content-sized snap.
  });
});

describe('fully expanded trip sheet', () => {
  it.each([700, 900])('keeps the camera above a sheet of height %i', (sheetHeight) => {
    const sizes = { windowH: 800, topInset: 100, bottomInset: 16 };
    const padding = tripMapPadding(sizes, sheetHeight);
    const center = (padding.paddingTop + sizes.windowH - padding.paddingBottom) / 2;
    const actualHeight = Math.min(sheetHeight, sizes.windowH - tripSheetMapTopInset(sizes));
    const sheetTop = sizes.windowH - actualHeight;
    expect(sheetTop).toBe(196);
    expect(center).toBeGreaterThan(sizes.topInset);
    expect(center).toBeLessThan(sheetTop);
    expect(sizes.windowH - padding.paddingBottom).toBeLessThanOrEqual(sheetTop);
  });
});
