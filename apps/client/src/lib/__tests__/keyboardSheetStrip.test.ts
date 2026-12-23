// TG8-03 (cross-review tg8-map-attribution-c2, round 2): with the keyboard open the
// booking sheet leaves the Mapbox logo's 44 pt strip under the address card, or the
// card gives its room while the keyboard is open. The covers come from the real
// keyboardSheetLayout and the ornaments from the real placeMapOrnaments.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_STRIP, placeMapOrnaments } from '@tricigo/utils';
import { KEYBOARD_SHEET_MIN, bookingSheetMaxHeight, keyboardSheetLayout, keyboardSheetMaxHeight } from '../mapPadding';

// Screens, keyboards (the real ones measured: 296 and 300 pt) and the address card's
// bottom at text scale 1, 1.3 and 2 (88, 120, 168), with the status bar's inset.
const SCREENS = [480, 568, 640, 720, 800, 932];
const KEYBOARDS = [296, 300];
const INSETS = [0, 24, 59];
const CARD_HEIGHTS = [56, 88, 136];

describe('the booking sheet on the keyboard keeps the logo strip (TG8-03)', () => {
  const rows = SCREENS.flatMap((h) => KEYBOARDS.flatMap((k) => INSETS.flatMap((inset) =>
    CARD_HEIGHTS.map((card) => ({ h, k, inset, cardBottom: inset + 8 + card })))));

  it.each(rows)('$h pt, $k pt keyboard, inset $inset, card to $cardBottom', ({ h, k, inset, cardBottom }) => {
    const l = keyboardSheetLayout({ mapHeight: h, raised: k, topInset: inset, topBarBottom: cardBottom });
    // Worst case: the content fills the sheet up to its maximum.
    const sheetTop = h - k - l.maxHeight;
    const top = l.hideTopBar ? inset : cardBottom;
    const b = placeMapOrnaments({ mapHeight: h, top, bottom: h - sheetTop });
    const ornTop = h - b - MAP_ORNAMENT_HEIGHT; // y of the ornaments' top edge
    const ornBottom = h - b; // y of their bottom edge
    expect(ornTop).toBeGreaterThanOrEqual(top);
    expect(ornBottom).toBeLessThanOrEqual(sheetTop);
    expect(sheetTop - top).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
    // The sheet is never taller than half the screen, and never negative.
    expect(l.maxHeight).toBeLessThanOrEqual(h / 2);
    expect(l.maxHeight).toBeGreaterThanOrEqual(0);
    // The card goes only when keeping it would leave a sheet too short to type in.
    if (l.hideTopBar) expect(h / 2 >= KEYBOARD_SHEET_MIN && h - k - cardBottom - MAP_ORNAMENT_STRIP < KEYBOARD_SHEET_MIN).toBe(true);
  });

  it('the reviewer’s cases: the sheet starts under the strip, not at 24, 60 or 100 pt', () => {
    for (const [h, k] of [[640, 296], [720, 300], [800, 300]] as const) {
      const max = keyboardSheetMaxHeight(h, k, 24, 88);
      expect(h - k - max).toBeGreaterThanOrEqual(88 + MAP_ORNAMENT_STRIP);
    }
    // 640 / 296 with a 120 pt card: the sheet keeps 180 pt and the card stays.
    expect(keyboardSheetLayout({ mapHeight: 640, raised: 296, topInset: 24, topBarBottom: 120 })).toEqual({ maxHeight: 180, hideTopBar: false });
    // With large text (card to 168) the sheet would be 132 pt: the card gives its room.
    expect(keyboardSheetLayout({ mapHeight: 640, raised: 296, topInset: 24, topBarBottom: 168 })).toEqual({ maxHeight: 276, hideTopBar: true });
  });
});

describe('the booking sheet with the keyboard closed keeps the logo strip (TG-8 sweep)', () => {
  const rows = SCREENS.flatMap((h) => INSETS.flatMap((inset) => CARD_HEIGHTS.map((card) => ({ h, inset, cardBottom: inset + 8 + card }))));
  it.each(rows)('$h pt, inset $inset, card to $cardBottom', ({ h, cardBottom }) => {
    const max = bookingSheetMaxHeight(h, cardBottom);
    const sheetTop = h - max;
    const b = placeMapOrnaments({ mapHeight: h, top: cardBottom, bottom: max });
    expect(h - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(cardBottom);
    expect(h - b).toBeLessThanOrEqual(sheetTop);
    expect(sheetTop - cardBottom).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
    expect(max).toBeLessThanOrEqual(h / 2);
  });
});
