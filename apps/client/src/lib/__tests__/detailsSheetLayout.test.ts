import { describe, expect, it } from 'vitest';
import { ADDRESS_CARD_FLOOR, addressCardMaxHeight, bookingSheetLayout } from '../mapPadding';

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

  it('never makes the sheet shorter than what does not scroll in it: the button stays on the screen', () => {
    const layout = bookingSheetLayout({
      mapHeight: 640, topReserved: 400, isDelivery: false,
      fixed: 96, line: 200, notice: 0, largeText: true,
    });
    expect(layout.maxHeight).toBeGreaterThanOrEqual(296);
    expect(layout.maxHeight).toBeLessThanOrEqual(640);
  });

  it.each([
    [640, 0, 200], [640, 0, 240], [640, 24, 200], [800, 24, 240], [568, 20, 200],
  ])('on a map of %i dp (%i of status bar) with a message of %i, the addresses leave room for the button and some list', (mapHeight, topInset, line) => {
    const height = addressCardMaxHeight({ mapHeight, top: topInset + 8, fixed: 96, line });
    expect(height).toBeGreaterThanOrEqual(ADDRESS_CARD_FLOOR);
    const topReserved = topInset + 8 + height;
    const { maxHeight } = bookingSheetLayout({ mapHeight, topReserved, isDelivery: false, fixed: 96, line, notice: 0, largeText: true });
    expect(maxHeight - 96 - line).toBeGreaterThanOrEqual(36); // Part of a vehicle, and the rest scrolls.
    expect(topReserved + maxHeight).toBeLessThanOrEqual(mapHeight); // The addresses never cover the sheet.
  });

  it('leaves the addresses whole when nothing long is said under the list', () => {
    expect(addressCardMaxHeight({ mapHeight: 640, top: 32, fixed: 96, line: 0 })).toBeGreaterThanOrEqual(380);
  });

  it('keeps the original normal-text sheet and its map space', () => {
    expect(bookingSheetLayout({
      mapHeight: 640, topReserved: 240, isDelivery: false,
      fixed: 96, line: 0, notice: 0,
    })).toEqual({ maxHeight: 240, noticeInList: false });
  });
});
