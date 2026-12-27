// TG-96 point 12: the trip sheet stops under the header, and its lowest height still holds the
// handle and the pinned step action.
import { describe, expect, it } from 'vitest';
import {
  ARRIVAL_PANEL_GAP, arrivalPanelMaxHeight, fitsPinnedMoney, MIN_SHEET_CONTENT_H, SHEET_HANDLE_H, STEP_ACTION_H, STEP_FOOTER_H,
  tripMapPadding, tripSheetHeight, tripSheetSnapPoints, tripSheetMapTopInset, tripSummarySnapPoints,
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
  it.each([400, 460, 486, 490, 514])('every snap holds the handle and a %i px footer when it fits', (footerH) => {
    for (const h of heights(footerH)) expect(h).toBeGreaterThanOrEqual(24 + footerH);
  });
  it('a footer taller than the room gets all of it at every snap, but a pixel for each, and never more', () => {
    expect(heights(600)).toEqual([below - 2, below - 1, below]);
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
    expect(footerH + SHEET_HANDLE_H).toBe(below - 2);
    for (let snap = 0; snap < 3; snap++) expect(tripSheetHeight({ ...sizes, footerH }, snap)).toBe(below - 2 + snap);
    // Room for the wait and its two buttons at 100 % (200 dp), and for its first lines on the smallest phone.
    expect(wait).toBeGreaterThanOrEqual(sizes.windowH === 568 ? 180 : 300);
  });

  it('is never negative, and there is no limit until the window has a height', () => {
    expect(arrivalPanelMaxHeight({ windowH: 300, topInset: 84, bottomInset: 48 }, 130)).toBe(0);
    expect(arrivalPanelMaxHeight({ windowH: 0, topInset: 84, bottomInset: 0 }, STEP_ACTION_H)).toBeUndefined();
  });
});

// Seen on the emulator, 3 of 3: with the wait in the footer the lowest height reached the middle one, and once the
// passenger answered the sheet stayed down, with only the button in view.
describe('the driver\'s place on the sheet, before and after the arrival wait (TG-403)', () => {
  const phones = [
    { windowH: 800, topInset: 84, bottomInset: 0 },
    { windowH: 800, topInset: 84, bottomInset: 48 },
    { windowH: 720, topInset: 84, bottomInset: 24 },
    { windowH: 568, topInset: 80, bottomInset: 0 },
    { windowH: 932, topInset: 119, bottomInset: 34 },
  ];
  type Sizes = (typeof phones)[number];
  const heights = (sizes: Sizes, footerH: number) => [0, 1, 2].map((i) => tripSheetHeight({ ...sizes, footerH }, i));
  /** What @gorhom/bottom-sheet 5 does when the heights change: it goes to the one of its index, and then takes
   *  as its index the first height equal to that one (animateToPosition, `detents.indexOf(position)`). */
  const follow = (sizes: Sizes, index: number, footers: number[]) =>
    footers.reduce((at, footerH) => { const all = heights(sizes, footerH); return all.indexOf(all[at]!); }, index);

  it.each(phones)('no two heights are the same, whatever the footer holds, and none takes more than the room: %o', (sizes) => {
    const below = sizes.windowH - tripSheetMapTopInset(sizes);
    for (let footerH = 0; footerH <= below + 60; footerH++) {
      const [low, middle, high] = heights(sizes, footerH) as [number, number, number];
      expect(middle, `footer ${footerH}: ${low}, ${middle}, ${high}`).toBeGreaterThan(low);
      expect(high, `footer ${footerH}: ${low}, ${middle}, ${high}`).toBeGreaterThan(middle);
      expect(high).toBeLessThanOrEqual(below);
    }
  });

  it.each(phones)('the wait comes, grows and goes, and the sheet is back where it was: %o', (sizes) => {
    const step = STEP_FOOTER_H + sizes.bottomInset;
    for (let wait = 80; wait <= 420; wait += 4) {
      for (const index of [0, 1, 2]) {
        expect(follow(sizes, index, [step, step + wait, step + wait + 56, step]), `${index}, a wait of ${wait}`).toBe(index);
      }
    }
  });

  it('while it waits the lowest and the middle are far enough apart for a touch not to change the place', () => {
    // The wait at 100 % text: 170 dp and its gap, over the step action.
    const [low, middle] = heights(phones[0]!, STEP_FOOTER_H + 178) as [number, number, number];
    expect(middle - low).toBeGreaterThanOrEqual(24);
  });
});

// TG-109: the money line is pinned above the step action, and each height grows by it.
describe('the pinned money line', () => {
  const MONEY = 60;
  const px = (sizes: Parameters<typeof tripSheetSnapPoints>[0]) =>
    tripSheetSnapPoints(sizes).map((_, i) => tripSheetHeight(sizes, i));

  it.each([0, 24, 48])('360 x 800, %i px below: what scrolls keeps the room it had at the opening and open heights', (bottomInset) => {
    const base = { windowH: 800, topInset: 84, bottomInset, footerH: 76 + bottomInset };
    const plain = px(base);
    const money = px({ ...base, footerH: base.footerH + MONEY, moneyH: MONEY });
    expect(money[0]).toBe(SHEET_HANDLE_H + base.footerH + MONEY);
    expect(money[1]).toBeCloseTo(plain[1]! + MONEY, 0);
    expect(money[2]).toBeCloseTo(plain[2]! + MONEY, 0);
  });

  it.each([0, 24, 48])('320 x 480, %i px below: every height holds the footer and never passes the map reserve', (bottomInset) => {
    const sizes = { windowH: 480, topInset: 84, bottomInset, footerH: 76 + bottomInset + MONEY, moneyH: MONEY };
    const below = 480 - tripSheetMapTopInset(sizes);
    const heights = px(sizes);
    for (const h of heights) {
      expect(h).toBeGreaterThanOrEqual(SHEET_HANDLE_H + sizes.footerH);
      expect(h).toBeLessThanOrEqual(below);
    }
    expect(heights[2]).toBe(below);
    expect(fitsPinnedMoney({ ...sizes, stepH: 60 })).toBe(true);
  });

  // TG-403: with two equal heights gorhom loses the driver's place on the sheet.
  it.each([320, 400, 480, 568, 640, 800, 915])('%i px high: the three heights are always different, whatever is pinned', (windowH) => {
    for (const bottomInset of [0, 24, 48]) {
      for (const moneyH of [44, 76, 96, 180]) {
        for (let footerH = 72 + moneyH; footerH <= 700; footerH += 7) {
          const sizes = { windowH, topInset: 84, bottomInset, footerH, moneyH };
          const [low, middle, high] = px(sizes) as [number, number, number];
          const said = `footer ${footerH}, money ${moneyH}: ${low}, ${middle}, ${high}`;
          expect(middle, said).toBeGreaterThan(low);
          expect(high, said).toBeGreaterThan(middle);
          expect(high, said).toBeLessThanOrEqual(windowH - tripSheetMapTopInset(sizes));
        }
      }
    }
  });

  it('without it the heights are the ones from before', () => {
    expect(tripSheetSnapPoints({ windowH: 800, topInset: 84, bottomInset: 16, moneyH: 0 })).toEqual([124, '38%', '90%']);
  });

  it('is pinned only while a row of what scrolls still fits above the footer', () => {
    const room = 480 - (84 + 96) - SHEET_HANDLE_H - 16 - 48;
    const sizes = { windowH: 480, topInset: 84, bottomInset: 48, moneyH: MONEY };
    expect(fitsPinnedMoney({ ...sizes, stepH: room - MONEY - MIN_SHEET_CONTENT_H })).toBe(true);
    expect(fitsPinnedMoney({ ...sizes, stepH: room - MONEY - MIN_SHEET_CONTENT_H + 1 })).toBe(false);
  });

  it('before anything is measured it is pinned', () => {
    expect(fitsPinnedMoney({ windowH: 480, topInset: 84, bottomInset: 48, stepH: 0, moneyH: 0 })).toBe(true);
    // The window itself can still be 0 on the first render.
    expect(fitsPinnedMoney({ windowH: 0, topInset: 84, bottomInset: 48, stepH: 0, moneyH: 0 })).toBe(true);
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

// TG-109: the summary opens tall enough to show the money. At half the room, a 360 x 640 phone showed
// only the check mark, and a 360 x 800 one hid the commission and what stays.
describe('the trip summary sheet', () => {
  /** Where the money card ends inside the content, as measured in Chromium: 100 % text, cash. */
  const MONEY_BOTTOM = 329;
  const px = (sizes: Parameters<typeof tripSummarySnapPoints>[0]) => {
    const below = sizes.windowH - tripSheetMapTopInset(sizes);
    return tripSummarySnapPoints(sizes).map((p) => (typeof p === 'number' ? p : below * parseFloat(p) / 100));
  };

  it('half the room until the card is measured, and when half is enough', () => {
    expect(tripSummarySnapPoints({ windowH: 800, topInset: 84, bottomInset: 24, moneyBottom: 0 })).toEqual(['50%', '90%']);
    expect(tripSummarySnapPoints({ windowH: 1000, topInset: 84, bottomInset: 24, moneyBottom: MONEY_BOTTOM })).toEqual(['50%', '90%']);
    // A window not known yet.
    expect(tripSummarySnapPoints({ windowH: 0, topInset: 84, bottomInset: 24, moneyBottom: MONEY_BOTTOM })).toEqual(['50%', '90%']);
  });

  it.each([[800, 0], [800, 24], [800, 48], [640, 0], [640, 24], [640, 48]])('a %i px window with %i px below: opens with the whole card above the system bar', (windowH, bottomInset) => {
    const [opening, top] = px({ windowH, topInset: 84, bottomInset, moneyBottom: MONEY_BOTTOM });
    expect(opening).toBe(SHEET_HANDLE_H + MONEY_BOTTOM + bottomInset);
    expect(top).toBeGreaterThan(opening!);
  });

  it.each([480, 560])('a %i px window: all the room there is, never over the map reserve', (windowH) => {
    const sizes = { windowH, topInset: 84, bottomInset: 48, moneyBottom: MONEY_BOTTOM };
    const below = windowH - tripSheetMapTopInset(sizes);
    // Never two equal heights: the sheet would take the first for the second (TG-403).
    expect(px(sizes)).toEqual([below - 1, below]);
  });
});
