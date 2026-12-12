// TG-96 point 12: the trip sheet stops under the header, and its lowest height still holds the
// handle and the pinned step action.
import { describe, expect, it } from 'vitest';
import { SHEET_HANDLE_H, STEP_FOOTER_H, tripSheetSnapPoints } from '../tripSheet';

describe('tripSheetSnapPoints', () => {
  it('keeps 20 % of the height under the header when it holds the pinned action', () => {
    // 360x800, gesture navigation: status bar 24, header 60, gesture bar 16.
    expect(tripSheetSnapPoints({ windowH: 800, topInset: 84, bottomInset: 16 })).toEqual([143, '38%', '90%']);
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
