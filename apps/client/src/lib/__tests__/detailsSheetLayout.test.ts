import { describe, expect, it } from 'vitest';
import { bookingSheetLayout } from '../mapPadding';

describe('large booking footers', () => {
  it.each([200, 240])('keeps a %i dp fixed message below the addresses and lets the list yield', (line) => {
    const layout = bookingSheetLayout({
      mapHeight: 640, topReserved: 240, isDelivery: false,
      fixed: 96, line, notice: 0, largeText: true,
    });
    expect(layout.maxHeight).toBe(356); // 640 - 240 - the 44 dp attribution strip.
    expect(layout.maxHeight - 96 - line).toBeGreaterThanOrEqual(0);
    expect(layout.maxHeight - 96 - line).toBeLessThan(144);
  });

  it('keeps the original normal-text sheet and its map space', () => {
    expect(bookingSheetLayout({
      mapHeight: 640, topReserved: 240, isDelivery: false,
      fixed: 96, line: 0, notice: 0,
    })).toEqual({ maxHeight: 240, noticeInList: false });
  });
});
