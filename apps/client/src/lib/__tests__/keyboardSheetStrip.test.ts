// TG-8 cycle 3 (cross-review tg8-map-attribution-c3): the booking map's sheets over a
// table of windows × text scale × keyboard × screen state, through the real sheetRoom
// and placeMapOrnaments. For each cell: (1) the sheet holds its fixed content and one
// usable row, or it is master's height (its list scrolls, as on master); (2) the logo
// strip is free; (3) where it is not, the sheet is exactly master's.
// The sizes are what the screen measures, at text scale 1, multiplied for larger text:
// the address card (two rows 88; three stops 191), the sheet's handle and paddings
// (24 + 8), the request button 56, the wallet notice 102, the pickup panel's paddings 36.
import { describe, expect, it } from 'vitest';
import { MAP_ORNAMENT_HEIGHT, MAP_ORNAMENT_STRIP, placeMapOrnaments } from '@tricigo/utils';
import { SHEET_USABLE_ROW, deliverySheetMaxHeight, masterBookingSheetMax, sheetRoom } from '../mapPadding';

const FADE = 20;
/** Windows where the strip has to be free (keyboard closed, text 1× and 1.3×). */
const STRIP_WINDOWS = [568, 640, 844, 915];
const ALL_WINDOWS = [360, 480, ...STRIP_WINDOWS];
const SCALES = [1, 1.3, 2];
const KEYBOARDS = [0, 300];
const SAFE = [{ top: 24, bottom: 0 }, { top: 59, bottom: 34 }];
type State = 'no_pickup' | 'addresses' | 'three_stops' | 'wallet_notice' | 'delivery';
const STATES: State[] = ['no_pickup', 'addresses', 'three_stops', 'wallet_notice', 'delivery'];

function cell(h: number, scale: number, keyboard: number, safe: { top: number; bottom: number }, state: State) {
  const card = (state === 'three_stops' ? 191 : 88) * scale;
  const topBarBottom = safe.top + 8 + card;
  const raised = keyboard > 0 ? keyboard + safe.bottom : 0;
  if (state === 'no_pickup') {
    // The pickup panel sits on the bottom edge (no keyboard there) and had no limit on master.
    const need = 20 + 16 + safe.bottom + SHEET_USABLE_ROW;
    return { r: sheetRoom({ mapHeight: h, raised: 0, topInset: safe.top, topBarBottom, masterMax: Infinity, need, canHideCard: false }), need, master: Infinity, topBarBottom, raised: 0 };
  }
  const fixed = 24 + 8 + (raised > 0 ? 0 : safe.bottom) + 56 * scale + (state === 'wallet_notice' ? 102 * scale : 0);
  const need = fixed + FADE + SHEET_USABLE_ROW;
  const master = masterBookingSheetMax({
    mapHeight: h, raised, topInset: safe.top, android: true,
    deliveryMax: state === 'delivery' ? deliverySheetMaxHeight(h, topBarBottom) : null,
  });
  const r = sheetRoom({ mapHeight: h, raised, topInset: safe.top, topBarBottom, masterMax: master, need, canHideCard: raised > 0 });
  return { r, need, master, topBarBottom, raised };
}

const rows = ALL_WINDOWS.flatMap((h) => SCALES.flatMap((scale) => KEYBOARDS.flatMap((keyboard) =>
  SAFE.flatMap((safe) => STATES.filter((s) => !(s === 'no_pickup' && keyboard > 0)).map((state) => ({ h, scale, keyboard, safe, state }))))));

describe('booking map sheets: room first, then the strip, else master', () => {
  it.each(rows)('$h pt, text $scale×, keyboard $keyboard, safe $safe.top/$safe.bottom, $state', ({ h, scale, keyboard, safe, state }) => {
    const { r, need, master, topBarBottom, raised } = cell(h, scale, keyboard, safe, state);
    // 1. Room for the content, or exactly master (whose list scrolls as before).
    if (r.maxHeight < need) expect(r.maxHeight).toBe(master);
    // Never taller than master.
    expect(r.maxHeight).toBeLessThanOrEqual(master);
    // 2. When the strip is said to be free, it is, with the sheet at its tallest.
    const top = r.hideTopBar ? safe.top : topBarBottom;
    const tallest = Number.isFinite(r.maxHeight) ? r.maxHeight : h;
    const sheetTop = h - raised - tallest;
    if (r.stripFree) {
      expect(sheetTop - top).toBeGreaterThanOrEqual(MAP_ORNAMENT_STRIP);
      const b = placeMapOrnaments({ mapHeight: h, top, bottom: h - sheetTop });
      expect(h - b - MAP_ORNAMENT_HEIGHT).toBeGreaterThanOrEqual(top);
      expect(h - b).toBeLessThanOrEqual(sheetTop);
    } else {
      // 3. Not free: master's height, never less.
      expect(r.maxHeight).toBe(master);
    }
    // The card steps aside only with the keyboard open.
    if (r.hideTopBar) expect(keyboard).toBeGreaterThan(0);
  });

  // Rule 2 must hold in these windows with the keyboard closed and text at 1× and 1.3×.
  // One cell cannot hold both: three stops at 1.3× on a 568 pt phone with a notch. The
  // address card reaches 315 and the sheet needs 215, so rule 3 gives master's sheet there.
  const KNOWN = new Set(['568/1.3/59/three_stops']);
  const stripRows = rows.filter((c) => STRIP_WINDOWS.includes(c.h) && c.keyboard === 0 && c.scale <= 1.3);
  it.each(stripRows)('strip free: $h pt, text $scale×, safe $safe.top/$safe.bottom, $state', ({ h, scale, keyboard, safe, state }) => {
    const r = cell(h, scale, keyboard, safe, state).r;
    expect(r.stripFree).toBe(!KNOWN.has(`${h}/${scale}/${safe.top}/${state}`));
  });
});

// What the table reports: the cells where the strip is not free (the sheet is master's).
function cellsWithoutStrip(): string[] {
  return rows.filter((c) => !cell(c.h, c.scale, c.keyboard, c.safe, c.state).r.stripFree)
    .map((c) => `${c.h}/${c.scale}x/kb${c.keyboard}/safe${c.safe.top}/${c.state}`);
}

describe('the table’s cells without a free strip', () => {
  it('are only in short windows, large text or with the keyboard open', () => {
    for (const c of rows) {
      if (cell(c.h, c.scale, c.keyboard, c.safe, c.state).r.stripFree) continue;
      expect(c.h < 568 || c.scale > 1.3 || c.keyboard > 0 || (c.h === 568 && c.state === 'three_stops')).toBe(true);
    }
    console.log('[strip not free]', cellsWithoutStrip().join(' '));
  });
});
