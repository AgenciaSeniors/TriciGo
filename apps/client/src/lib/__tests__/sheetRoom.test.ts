// TG-8 cycle 3 (cross-review tg8-map-attribution-c3): one order for every sheet over
// the booking map. 1. Every action and field stays reachable: the sheet never gets
// less than its measured fixed content plus one usable row. 2. Then the logo strip is
// kept free. 3. When the window cannot hold both, the sheet is as tall as on master.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_STRIP } from '@tricigo/utils';
import { SHEET_USABLE_ROW, masterBookingSheetMax, sheetRoom } from '../mapPadding';

const FADE = 20;

describe('sheetRoom: the reviewer’s numbers', () => {
  it('C3-01: three stops push the card to 414 on a 480 pt screen; the sheet keeps master’s 240', () => {
    const master = masterBookingSheetMax({ mapHeight: 480, raised: 0, topInset: 24, android: true, deliveryMax: null });
    expect(master).toBe(240);
    const r = sheetRoom({ mapHeight: 480, raised: 0, topInset: 24, topBarBottom: 414, masterMax: master, need: 96 + FADE + SHEET_USABLE_ROW, canHideCard: false });
    expect(r.maxHeight).toBe(240);
    expect(r.stripFree).toBe(false);
    expect(r.hideTopBar).toBe(false);
  });

  it('C3-02: keyboard 300 on 720, card to 200, wallet notice: the card steps aside and the field fits', () => {
    const need = 96 + 102 + FADE + SHEET_USABLE_ROW;
    const master = masterBookingSheetMax({ mapHeight: 720, raised: 300, topInset: 24, android: true, deliveryMax: null });
    const r = sheetRoom({ mapHeight: 720, raised: 300, topInset: 24, topBarBottom: 200, masterMax: master, need, canHideCard: true });
    expect(r.maxHeight).toBeGreaterThanOrEqual(need);
    expect(r.hideTopBar).toBe(true);
    expect(720 - 300 - r.maxHeight - 24).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
  });

  it('C3-03: the pickup panel under a card to 240 on a 480 pt screen is capped and scrolls', () => {
    const r = sheetRoom({ mapHeight: 480, raised: 0, topInset: 24, topBarBottom: 240, masterMax: Infinity, need: 36 + SHEET_USABLE_ROW, canHideCard: false });
    expect(r.maxHeight).toBe(480 - 240 - MAP_ORNAMENT_STRIP);
    expect(r.stripFree).toBe(true);
  });

  it('not measured yet: master’s height', () => {
    const r = sheetRoom({ mapHeight: 640, raised: 0, topInset: 24, topBarBottom: 120, masterMax: 320, need: null, canHideCard: false });
    expect(r).toEqual({ maxHeight: 320, hideTopBar: false, stripFree: false });
  });

  it('never taller than master, even when the strip leaves more', () => {
    const r = sheetRoom({ mapHeight: 932, raised: 0, topInset: 59, topBarBottom: 150, masterMax: 466, need: 200, canHideCard: false });
    expect(r.maxHeight).toBe(466);
    expect(r.stripFree).toBe(true);
  });
});
