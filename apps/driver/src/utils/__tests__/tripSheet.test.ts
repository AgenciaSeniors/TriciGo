// TG-108: the sheet opens with the step block in view and never goes above the header.
import { describe, expect, it } from 'vitest';
import { roundBlockHeight, SHEET_HANDLE_H, tripSheetSnapPoints } from '../tripSheet';

describe('tripSheetSnapPoints', () => {
  it('opens at the step block and stops under the header', () => {
    const points = tripSheetSnapPoints({ stepBlockH: 240, windowH: 800, topInset: 84 });
    expect(points[0]).toBe(240 + SHEET_HANDLE_H + 12);
    expect(points[points.length - 1]).toBe(800 - 84);
    expect([...points].sort((a, b) => a - b)).toEqual(points);
  });

  it('caps a tall block at 60 % of the space below the header', () => {
    const [first] = tripSheetSnapPoints({ stepBlockH: 700, windowH: 800, topInset: 84 });
    expect(first).toBe(Math.round(716 * 0.6));
  });

  it('opens at 38 % before the block is measured', () => {
    const [first] = tripSheetSnapPoints({ stepBlockH: null, windowH: 800, topInset: 84 });
    expect(first).toBe(Math.round(716 * 0.38));
  });

  it('rounds the block to 8 px so the sheet does not chase every re-render', () => {
    expect(roundBlockHeight(241)).toBe(248);
    expect(roundBlockHeight(248)).toBe(248);
  });
});
